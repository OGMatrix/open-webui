"""The compaction fire point: what it is, and what it is worked out from.

The fuse these tests pin down: an explicit threshold is the point compaction
fires at (what the admin setting promises), while zero means work the point
out from the model's own context window -- and a model that states no window
gets no guess, because compacting a million-token model at six thousand would
mangle every long conversation to guard against an overflow that was never
coming.
"""

import asyncio
from types import SimpleNamespace

from open_webui.models.config import Config
from open_webui.utils import context_compaction as cc


def run(coroutine):
    return asyncio.run(coroutine)


class FakeConfig:
    """Stands in for the stored config while a test drives the engine."""

    def __init__(self, monkeypatch, values):
        defaults = {
            'chat.context_compaction.enable': True,
            'chat.context_compaction.token_threshold': 0,
            'chat.context_compaction.token_cap': 0,
            'chat.context_compaction.retention_percentage': 40,
            'chat.context_compaction.prompt_template': '',
        }
        defaults.update(values)

        async def get_many(*keys, db=None):
            return {key: defaults[key] for key in keys if key in defaults}

        monkeypatch.setattr(Config, 'get_many', get_many)


CONFIG = {
    'enable': True,
    'token_threshold': 0,
    'token_cap': 0,
    'retention_percentage': 40,
    'prompt_template': '',
}


class TestWhatTheStoredConfigKeeps:
    def test_a_zero_threshold_stays_zero(self, monkeypatch):
        # Zero is "work it out from the model", not a number to fold into a
        # fixed figure. The engine used to coerce it to 80000, which overflows
        # a 32k model long before firing and wastes most of a 200k one.
        FakeConfig(monkeypatch, {})
        config = run(cc._load_config())
        assert config['token_threshold'] == 0

    def test_an_explicit_threshold_survives_verbatim(self, monkeypatch):
        FakeConfig(monkeypatch, {'chat.context_compaction.token_threshold': 12000})
        config = run(cc._load_config())
        assert config['token_threshold'] == 12000

    def test_an_unset_cap_is_zero_and_a_set_cap_is_itself(self, monkeypatch):
        FakeConfig(monkeypatch, {})
        assert run(cc._load_config())['token_cap'] == 0
        FakeConfig(monkeypatch, {'chat.context_compaction.token_cap': 50000})
        assert run(cc._load_config())['token_cap'] == 50000


class TestTheFirePoint:
    def test_an_explicit_threshold_is_the_fire_point(self):
        config = {**CONFIG, 'token_threshold': 30000}
        fire, window, source = cc._resolve_threshold(config, {})
        assert fire == 30000
        assert window == 0  # no model stated, nothing to detect
        assert source == 'unknown'

    def test_the_cap_trims_an_explicit_threshold(self):
        config = {**CONFIG, 'token_threshold': 30000, 'token_cap': 20000}
        fire, _window, _source = cc._resolve_threshold(config, {})
        assert fire == 20000

    def test_a_chat_threshold_beats_the_global_one(self):
        config = {**CONFIG, 'token_threshold': 30000}
        fire, _window, _source = cc._resolve_threshold(config, {'compact_token_threshold': 15000})
        assert fire == 15000

    def test_an_explicit_threshold_needs_no_window_to_fire(self):
        # The admin chose the number on purpose; a model that states nothing
        # must not stop it from firing.
        config = {**CONFIG, 'token_threshold': 30000}
        fire, window, source = cc._resolve_threshold(config, {})
        assert fire == 30000
        assert window == 0
        assert source == 'unknown'

    def test_zero_works_the_fire_point_out_from_the_model(self):
        # A 100k window: the answer's room (capped at 4096) and a 5% safety
        # reserve (5000) come out before anything is spent, and the trigger
        # sits at 85% of what is usable.
        model = {'context_length': 100000}
        fire, window, source = cc._resolve_threshold(CONFIG, {}, model=model, model_id='m')
        usable = 100000 - 4096 - 5000
        assert window == 100000
        assert source == 'model'
        assert fire == int(usable * 0.85)

    def test_a_pinned_num_ctx_outranks_the_model(self):
        model = {'context_length': 100000}
        fire, window, source = cc._resolve_threshold(CONFIG, {'num_ctx': 32000}, model=model, model_id='m')
        usable = 32000 - 4000 - 1600  # 32000//8 output room, 5% safety
        assert window == 32000
        assert source == 'model'
        assert fire == int(usable * 0.85)

    def test_a_generation_limit_is_left_room_for(self):
        model = {'context_length': 100000}
        fire, _window, _source = cc._resolve_threshold(CONFIG, {'max_tokens': 8000}, model=model, model_id='m')
        usable = 100000 - 8000 - 5000
        assert fire == int(usable * 0.85)

    def test_a_model_that_states_no_window_gets_no_guess(self):
        # The harm is asymmetric: firing on an invented window mangles long
        # conversations on models that never needed compacting.
        fire, window, source = cc._resolve_threshold(CONFIG, {}, model={'id': 'm'}, model_id='m')
        assert fire == 0
        assert window == 0
        assert source == 'unknown'


class TestWhatTheMeterIsTold:
    def test_the_payload_says_where_the_window_came_from(self):
        usage = cc._build_context_usage(5000, 10000, 32000, 'model', True)
        assert usage['tokens'] == 5000
        assert usage['threshold'] == 10000
        assert usage['percent'] == 50
        assert usage['window'] == 32000
        assert usage['window_source'] == 'model'
        assert usage['enabled'] is True

    def test_an_unknown_window_reads_as_zero_and_no_percent(self):
        usage = cc._build_context_usage(5000, 0, 0, 'unknown', True)
        assert usage['window'] == 0
        assert usage['window_source'] == 'unknown'
        assert usage['percent'] == 0

    def test_the_usage_endpoint_reports_an_unknown_window_rather_than_hiding(self, monkeypatch):
        FakeConfig(monkeypatch, {})
        chat = SimpleNamespace(
            id='c1',
            current_message_id='m1',
            chat={'history': {'currentId': 'm1', 'messages': {'m1': {'id': 'm1', 'role': 'user', 'content': 'hi'}}}},
        )

        async def no_messages(chat_id):
            return {'m1': {'id': 'm1', 'role': 'user', 'content': 'hi'}}

        monkeypatch.setattr(cc.Chats, 'get_messages_map_by_chat_id', staticmethod(no_messages))
        usage = run(cc.get_chat_context_usage(chat, 'some-model'))
        assert usage is not None
        assert usage['window'] == 0
        assert usage['window_source'] == 'unknown'
        # Nothing fires against a window nobody stated.
        assert usage['threshold'] == 0

    def test_a_chat_threshold_reaches_the_payload(self, monkeypatch):
        FakeConfig(monkeypatch, {})
        chat = SimpleNamespace(
            id='c1',
            current_message_id='m1',
            chat={
                'params': {'compact_token_threshold': 5000},
                'history': {'currentId': 'm1', 'messages': {'m1': {'id': 'm1', 'role': 'user', 'content': 'hi'}}},
            },
        )

        async def no_messages(chat_id):
            return {'m1': {'id': 'm1', 'role': 'user', 'content': 'hi'}}

        monkeypatch.setattr(cc.Chats, 'get_messages_map_by_chat_id', staticmethod(no_messages))
        usage = run(cc.get_chat_context_usage(chat, 'some-model'))
        assert usage['threshold'] == 5000
        assert usage['percent'] == round(usage['tokens'] / 5000 * 100)


def conversation(turns=6, words=12):
    return [{'id': f'u{i}', 'role': 'user', 'content': ' '.join(['word'] * words)} for i in range(turns)]


class TestTheSplitDecides:
    def test_no_window_no_compaction(self, monkeypatch):
        FakeConfig(monkeypatch, {})
        split = run(cc.split_messages(conversation(), {}, request=None))
        assert split.compacted == []
        assert len(split.messages) == 6

    def test_an_explicit_threshold_below_the_history_compacts(self, monkeypatch):
        FakeConfig(monkeypatch, {'chat.context_compaction.token_threshold': 1})
        split = run(cc.split_messages(conversation(), {}))
        assert split.compacted
        assert split.messages  # something verbatim is always kept

    def test_compaction_off_leaves_everything_alone(self, monkeypatch):
        FakeConfig(monkeypatch, {'chat.context_compaction.enable': False})
        split = run(cc.split_messages(conversation(), {}, request=None))
        assert split.compacted == []
        assert len(split.messages) == 6

    def test_the_window_reaches_the_split_when_a_model_is_given(self, monkeypatch):
        # A 32k model fires far below the 80000 the engine used to force on
        # everything; this history is tiny, so nothing compacts under either --
        # the assertion that matters is that the fire point is model-sized.
        FakeConfig(monkeypatch, {})
        messages = conversation(turns=6, words=12)
        model = {'context_length': 32000}
        config = run(cc._load_config())
        fire, _window, _source = cc._resolve_threshold(config, {}, model=model, model_id='m')
        assert fire < 80000
        split = run(cc.split_messages(messages, {}, model=model, model_id='m'))
        assert split.compacted == []
