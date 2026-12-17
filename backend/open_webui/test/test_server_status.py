"""The live-server status probe: what it reads, and what it refuses to read.

The panel this feeds shows what the server behind the current model says about
itself right now — what is resident, how full the KV cache is, how deep the
queue runs. These tests pin the two halves that can fail silently: the
Prometheus reader (a misparse reads as "zero busy" forever, the worst lie a
status panel can tell) and the connection resolver (a wrong index probes the
wrong server and reports its health as the model's).
"""

import asyncio
from types import SimpleNamespace

from open_webui.models.config import Config
from open_webui.routers import server_status as ss


def run(coroutine):
    return asyncio.run(coroutine)


class TestThePrometheusReader:
    def test_reads_a_plain_gauge(self):
        series = ss._parse_prometheus('vllm:num_requests_running 3\n')
        assert series['vllm:num_requests_running'][''] == 3

    def test_reads_a_labelled_gauge_and_ignores_the_labels_for_the_sum(self):
        text = (
            'vllm:num_requests_running{model_name="m",finished_request="f"} 2\n'
            'vllm:num_requests_running{model_name="m",finished_request=""} 1\n'
        )
        series = ss._parse_prometheus(text)
        assert ss._sum(series['vllm:num_requests_running']) == 3

    def test_reads_a_value_with_a_timestamp(self):
        series = ss._parse_prometheus('vllm:num_requests_waiting 0 1718900000.123\n')
        assert series['vllm:num_requests_waiting'][''] == 0

    def test_reads_a_fractional_gauge(self):
        series = ss._parse_prometheus('vllm:gpu_cache_usage_perc 0.4217\n')
        assert series['vllm:gpu_cache_usage_perc'][''] == 0.4217

    def test_skips_comments_help_and_type_lines(self):
        text = (
            '# HELP vllm:num_requests_running Requests running.\n'
            '# TYPE vllm:num_requests_running gauge\n'
            'vllm:num_requests_running 1\n'
        )
        series = ss._parse_prometheus(text)
        assert ss._sum(series['vllm:num_requests_running']) == 1

    def test_skips_metrics_it_does_not_care_about(self):
        text = 'vllm:e2e_request_latency_seconds_count 42\npython_gc_objects_collected_total 7\n'
        series = ss._parse_prometheus(text)
        assert series == {}

    def test_a_malformed_line_is_skipped_not_fatal(self):
        text = 'vllm:num_requests_running not-a-number\nvllm:num_requests_waiting 2\n'
        series = ss._parse_prometheus(text)
        assert ss._sum(series['vllm:num_requests_waiting']) == 2
        assert 'vllm:num_requests_running' not in series

    def test_empty_text_reads_as_nothing(self):
        assert ss._parse_prometheus('') == {}
        assert ss._parse_prometheus('# only comments\n') == {}

    def test_unwraps_escaped_label_values(self):
        series = ss._parse_prometheus('vllm:num_requests_running{model_name="a\\"b"} 5\n')
        assert list(series['vllm:num_requests_running'].keys()) == ['model_name=a"b']


class TestTheVllmExtraction:
    def test_reads_the_full_set(self):
        text = (
            'vllm:gpu_cache_usage_perc 0.5\n'
            'vllm:num_requests_running 2\n'
            'vllm:num_requests_waiting 1\n'
            'vllm:prompt_tokens_total 1000\n'
            'vllm:generation_tokens_total 500\n'
        )
        out = ss._extract_vllm(ss._parse_prometheus(text))
        assert out == {
            'running': 2,
            'waiting': 1,
            'kvCacheUsage': 0.5,
            'promptTokens': 1000,
            'generationTokens': 500,
        }

    def test_falls_back_to_the_cpu_cache_when_there_is_no_gpu_one(self):
        text = 'vllm:cpu_cache_usage_perc 0.25\n'
        out = ss._extract_vllm(ss._parse_prometheus(text))
        assert out['kvCacheUsage'] == 0.25

    def test_a_server_that_reports_nothing_reads_as_up_but_silent(self):
        # /metrics answered 200 but carried no vllm families: the panel must
        # not invent zeroes that read as "idle".
        out = ss._extract_vllm(ss._parse_prometheus('# nothing here\n'))
        assert out['running'] is None
        assert out['kvCacheUsage'] is None

    def test_sums_across_label_sets(self):
        text = (
            'vllm:num_requests_running{model_name="a"} 2\n'
            'vllm:num_requests_running{model_name="b"} 3\n'
        )
        out = ss._extract_vllm(ss._parse_prometheus(text))
        assert out['running'] == 5


class TestTheLlamacppExtraction:
    def test_reads_the_newer_families(self):
        text = (
            'llamacpp:requests_processing 1\n'
            'llamacpp:requests_deferred 0\n'
            'llamacpp:kv_cache_usage_ratio 0.3\n'
            'llamacpp:tokens_evaluated_total 800\n'
            'llamacpp:tokens_predicted_total 200\n'
        )
        out = ss._extract_llamacpp(ss._parse_prometheus(text))
        assert out == {
            'running': 1,
            'waiting': 0,
            'kvCacheUsage': 0.3,
            'promptTokens': 800,
            'generationTokens': 200,
        }

    def test_an_older_build_that_publishes_nothing_reads_as_silent(self):
        out = ss._extract_llamacpp(ss._parse_prometheus(''))
        assert out['running'] is None
        assert out['kvCacheUsage'] is None


class TestTheRootStripping:
    def test_strips_the_v1_suffix(self):
        assert ss._strip_api_suffix('http://host:8000/v1') == 'http://host:8000'

    def test_strips_a_trailing_slash_only(self):
        assert ss._strip_api_suffix('http://host:8000/') == 'http://host:8000'

    def test_leaves_a_root_without_a_suffix_alone(self):
        assert ss._strip_api_suffix('http://host:8000') == 'http://host:8000'

    def test_strips_the_api_style_suffixes(self):
        assert ss._strip_api_suffix('http://host:1234/api/v1') == 'http://host:1234'


class FakeConfig:
    def __init__(self, monkeypatch, values):
        async def get_many(*keys, db=None):
            return {key: values[key] for key in keys if key in values}

        monkeypatch.setattr(Config, 'get_many', get_many)


def registry(models):
    return SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(MODELS=models)))


class TestTheConnectionResolver:
    def test_an_unknown_model_resolves_to_nothing(self, monkeypatch):
        FakeConfig(monkeypatch, {'ollama.enable': True, 'ollama.base_urls': [], 'ollama.api_configs': {}})
        assert run(ss._resolve_connections('nope', registry({}), None)) == []

    def test_an_ollama_model_resolves_through_its_url_indices(self, monkeypatch):
        FakeConfig(
            monkeypatch,
            {
                'ollama.enable': True,
                'ollama.base_urls': ['http://a:11434', 'http://b:11434'],
                'ollama.api_configs': {'0': {'key': 'ka'}},
            },
        )
        models = {'m': {'ollama': {'model': 'm'}, 'urls': [0, 1]}}
        found = run(ss._resolve_connections('m', registry(models), None))
        assert found == [('ollama', 'http://a:11434', {'key': 'ka'}), ('ollama', 'http://b:11434', {})]

    def test_a_disabled_ollama_resolves_to_nothing(self, monkeypatch):
        FakeConfig(
            monkeypatch,
            {'ollama.enable': False, 'ollama.base_urls': ['http://a:11434'], 'ollama.api_configs': {}},
        )
        models = {'m': {'ollama': {'model': 'm'}, 'urls': [0]}}
        assert run(ss._resolve_connections('m', registry(models), None)) == []

    def test_an_openai_model_resolves_through_its_url_index(self, monkeypatch):
        FakeConfig(
            monkeypatch,
            {
                'openai.enable': True,
                'openai.api_base_urls': ['http://vllm:8000/v1'],
                'openai.api_keys': ['k'],
                'openai.api_configs': {'0': {'provider': 'vllm'}},
            },
        )
        models = {'m': {'openai': {'id': 'm'}, 'urlIdx': 0}}
        found = run(ss._resolve_connections('m', registry(models), None))
        assert found == [('openai', 'http://vllm:8000/v1', {'provider': 'vllm'})]

    def test_a_disabled_connection_resolves_to_nothing(self, monkeypatch):
        FakeConfig(
            monkeypatch,
            {
                'openai.enable': False,
                'openai.api_base_urls': ['http://vllm:8000/v1'],
                'openai.api_keys': ['k'],
                'openai.api_configs': {},
            },
        )
        models = {'m': {'openai': {'id': 'm'}, 'urlIdx': 0}}
        assert run(ss._resolve_connections('m', registry(models), None)) == []

    def test_a_function_model_resolves_to_nothing(self, monkeypatch):
        # Functions are not served by a server of ours; there is nothing to probe.
        FakeConfig(monkeypatch, {'ollama.enable': True, 'ollama.base_urls': [], 'ollama.api_configs': {}})
        models = {'m': {'function': {'id': 'm'}}}
        assert run(ss._resolve_connections('m', registry(models), None)) == []
