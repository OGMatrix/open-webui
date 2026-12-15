"""Voluntary two-factor: the fork's self-service MFA on upstream's rails.

Upstream's MFA is all-or-nothing: enforcement on forces every account to
enroll at sign-in, enforcement off offers nothing at all. The fused system
adds a middle ground -- while enforcement is off, anyone may add an
authenticator themselves, enrolled accounts are challenged at sign-in, and
the owner can turn it back off with proof of possession. These tests pin
the gates that make that possible without weakening enforcement.
"""

import asyncio
import time
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from open_webui.models.auths import AuthModel, MfaChallenge, MfaData
from open_webui.utils import auth as auth_utils
from open_webui.utils import mfa as mfa_utils
from open_webui.utils.mfa import MfaConfigForm


def run(coroutine):
    return asyncio.run(coroutine)


def now() -> int:
    return int(time.time())


def config(enforce=False, self_service=True, oauth_bypass=False, header_bypass=False):
    return MfaConfigForm(
        ENABLE_MFA=enforce,
        MFA_ALLOW_OAUTH_BYPASS=oauth_bypass,
        MFA_ALLOW_TRUSTED_HEADER_BYPASS=header_bypass,
        MFA_ALLOW_SELF_SERVICE=self_service,
    )


def fake_config(the_config):
    async def get():
        return the_config

    return get


def credential(secret=None, hashes=(), stamp='s1', challenge=None):
    return AuthModel(
        id='u1',
        email='user@example.com',
        password='hashed',
        mfa=MfaData(secret=secret, recovery_hashes=list(hashes), login_challenge=challenge),
        session_stamp=stamp,
    )


def fake_limit(auth):
    async def limit(user_id, kind, *, expected_stamp=None, check_stamp=False):
        return auth

    return limit


def challenge_of(token, kind, stamp='s1'):
    return MfaChallenge(
        token_hash=mfa_utils.token_hash(token),
        type=kind,
        expires_at=now() + 300,
        auth_method='password',
        auth_time=now(),
        session_stamp=stamp,
    )


def recent_session():
    return {'auth_time': now(), 'session_stamp': 's1', 'auth_method': 'password'}


async def silent_event(name, user_id=None, *, request=None, reason=None):
    pass


class TestWhoGetsChallenged:
    def test_enforcement_decides_for_everyone(self):
        assert mfa_utils.must_verify_mfa('password', config(enforce=True), None) is True

    def test_an_enrolled_account_is_challenged_even_when_nothing_is_enforced(self):
        # The voluntary fuse: protection the user chose for themselves is
        # asked for at sign-in, with or without an enforcement policy.
        assert mfa_utils.must_verify_mfa('password', config(), credential(secret='enc').mfa) is True

    def test_an_account_without_a_factor_is_left_alone(self):
        assert mfa_utils.must_verify_mfa('password', config(), credential().mfa) is False
        assert mfa_utils.must_verify_mfa('password', config(), None) is False

    def test_turning_self_service_off_dormates_the_factor(self):
        assert mfa_utils.must_verify_mfa('password', config(self_service=False), credential(secret='enc').mfa) is False

    def test_a_bypass_exempts_the_method_even_for_volunteers(self):
        # A bypass means the operator decided that method proves identity on
        # its own; that holds for a voluntarily protected account too.
        enrolled = credential(secret='enc').mfa
        assert mfa_utils.must_verify_mfa('oauth', config(oauth_bypass=True), enrolled) is False
        assert mfa_utils.must_verify_mfa('trusted_header', config(header_bypass=True), enrolled) is False

    def test_without_a_bypass_an_enrolled_oauth_account_is_still_challenged(self):
        assert mfa_utils.must_verify_mfa('oauth', config(), credential(secret='enc').mfa) is True

    def test_enforcement_semantics_are_untouched(self):
        assert mfa_utils.is_mfa_required('password', config(enforce=True)) is True
        assert mfa_utils.is_mfa_required('password', config()) is False
        assert mfa_utils.is_mfa_required('oauth', config(enforce=True, oauth_bypass=True)) is False
        assert mfa_utils.is_mfa_required('trusted_header', config(enforce=True, header_bypass=True)) is False


class TestTheSetupChallenge:
    def test_setup_continues_through_the_enrollment_screen(self):
        response = mfa_utils.challenge_response('u1.token', challenge_of('u1.token', 'setup'))
        assert response['next_step'] == 'enroll'

    def test_replace_and_verify_keep_their_steps(self):
        assert mfa_utils.challenge_response('t', challenge_of('t', 'replace'))['next_step'] == 'enroll'
        assert mfa_utils.challenge_response('t', challenge_of('t', 'verify'))['next_step'] == 'verify'
        assert mfa_utils.challenge_response('t', challenge_of('t', 'recover'))['next_step'] == 'recover'


class TestStartingSetup:
    def test_a_closed_door_refuses(self, monkeypatch):
        monkeypatch.setattr(mfa_utils, 'get_mfa_config', fake_config(config(self_service=False)))
        with pytest.raises(HTTPException) as caught:
            run(mfa_utils.start_mfa_setup('u1', recent_session()))
        assert caught.value.status_code == 403

    def test_a_stale_session_must_reauthenticate(self, monkeypatch):
        monkeypatch.setattr(mfa_utils, 'get_mfa_config', fake_config(config()))
        claims = recent_session()
        claims['auth_time'] = now() - 4000
        with pytest.raises(HTTPException) as caught:
            run(mfa_utils.start_mfa_setup('u1', claims))
        assert caught.value.status_code == 403
        assert caught.value.detail == 'reauthentication_required'

    def test_an_enrolled_account_replaces_instead(self, monkeypatch):
        monkeypatch.setattr(mfa_utils, 'get_mfa_config', fake_config(config()))
        monkeypatch.setattr(mfa_utils, 'limit_account', fake_limit(credential(secret='enc')))
        with pytest.raises(HTTPException) as caught:
            run(mfa_utils.start_mfa_setup('u1', recent_session()))
        assert caught.value.status_code == 409

    def test_a_setup_challenge_rides_the_manage_slot(self, monkeypatch):
        monkeypatch.setattr(mfa_utils, 'get_mfa_config', fake_config(config()))
        auth = credential()
        saved = {}

        async def save(the_auth, mfa_data, *, revoke=False):
            saved['mfa'] = mfa_data
            return the_auth

        async def event(name, user_id=None, *, request=None, reason=None):
            pass

        monkeypatch.setattr(mfa_utils, 'limit_account', fake_limit(auth))
        monkeypatch.setattr(mfa_utils, 'save_mfa', save)
        monkeypatch.setattr(mfa_utils, 'record_mfa_event', event)

        response = run(mfa_utils.start_mfa_setup('u1', recent_session()))
        assert response['next_step'] == 'enroll'
        assert response['challenge_token']
        assert saved['mfa'].manage_challenge.type == 'setup'

    def test_the_setup_challenge_is_found_in_the_manage_slot(self, monkeypatch):
        token = 'u1.setup'
        auth = credential()
        auth.mfa.manage_challenge = challenge_of(token, 'setup')

        async def get_auth(user_id):
            return auth

        async def get_user(user_id):
            return SimpleNamespace(role='user')

        monkeypatch.setattr(mfa_utils, 'get_auth', get_auth)
        monkeypatch.setattr(mfa_utils, 'get_mfa_config', fake_config(config()))
        monkeypatch.setattr(mfa_utils.Users, 'get_user_by_id', get_user)

        _, _, _, challenge, slot = run(mfa_utils.load_challenge(token, {'enroll', 'replace', 'setup'}))
        assert slot == 'manage_challenge'
        assert challenge.type == 'setup'

    def test_a_closed_door_refuses_every_challenge(self, monkeypatch):
        token = 'u1.abc'
        auth = credential(secret='enc', challenge=challenge_of(token, 'verify'))

        async def get_auth(user_id):
            return auth

        async def get_user(user_id):
            return SimpleNamespace(role='user')

        monkeypatch.setattr(mfa_utils, 'get_auth', get_auth)
        monkeypatch.setattr(mfa_utils, 'get_mfa_config', fake_config(config(self_service=False)))
        monkeypatch.setattr(mfa_utils.Users, 'get_user_by_id', get_user)

        with pytest.raises(HTTPException) as caught:
            run(mfa_utils.load_challenge(token, {'verify'}))
        assert caught.value.status_code == 403

    def test_a_voluntary_account_can_still_be_challenged(self, monkeypatch):
        token = 'u1.abc'
        auth = credential(secret='enc', challenge=challenge_of(token, 'verify'))

        async def get_auth(user_id):
            return auth

        async def get_user(user_id):
            return SimpleNamespace(role='user')

        monkeypatch.setattr(mfa_utils, 'get_auth', get_auth)
        monkeypatch.setattr(mfa_utils, 'get_mfa_config', fake_config(config()))
        monkeypatch.setattr(mfa_utils.Users, 'get_user_by_id', get_user)

        _, _, _, challenge, _ = run(mfa_utils.load_challenge(token, {'verify'}))
        assert challenge.type == 'verify'


class TestTurningItOff:
    def test_policy_protected_accounts_cannot_self_disable(self, monkeypatch):
        monkeypatch.setattr(mfa_utils, 'get_mfa_config', fake_config(config(enforce=True)))
        with pytest.raises(HTTPException) as caught:
            run(mfa_utils.disable_mfa('u1', recent_session(), '123456'))
        assert caught.value.status_code == 403

    def test_nothing_to_remove(self, monkeypatch):
        monkeypatch.setattr(mfa_utils, 'get_mfa_config', fake_config(config()))
        monkeypatch.setattr(mfa_utils, 'limit_account', fake_limit(credential()))
        with pytest.raises(HTTPException) as caught:
            run(mfa_utils.disable_mfa('u1', recent_session(), '123456'))
        assert caught.value.status_code == 409

    def test_disabling_wipes_the_factor_and_keeps_the_session(self, monkeypatch):
        monkeypatch.setattr(mfa_utils, 'get_mfa_config', fake_config(config()))
        auth = credential(secret='enc', hashes=['h1'], challenge=challenge_of('t', 'verify'))
        monkeypatch.setattr(mfa_utils, 'limit_account', fake_limit(auth))
        monkeypatch.setattr(mfa_utils, 'record_mfa_event', silent_event)
        calls = []

        async def save(the_auth, mfa_data, *, revoke=False):
            calls.append(revoke)
            the_auth.mfa = mfa_data
            return the_auth

        consumed = []

        def consume(mfa_data, code, recovery):
            consumed.append((code, recovery))

        monkeypatch.setattr(mfa_utils, 'save_mfa', save)
        monkeypatch.setattr(mfa_utils, 'consume_factor', consume)

        result = run(mfa_utils.disable_mfa('u1', recent_session(), '123456'))

        assert result == {'disabled': True}
        # Proof of possession: a current TOTP code, never a recovery code.
        assert consumed == [('123456', False)]
        assert auth.mfa.secret is None
        assert auth.mfa.recovery_hashes == []
        assert auth.mfa.login_challenge is None
        # Sessions stay: the person typing a current code is the person it protects.
        assert calls == [False]

    def test_a_wrong_code_leaves_the_factor_alone(self, monkeypatch):
        monkeypatch.setattr(mfa_utils, 'get_mfa_config', fake_config(config()))
        auth = credential(secret='enc')
        monkeypatch.setattr(mfa_utils, 'limit_account', fake_limit(auth))
        events = []

        async def event(name, user_id=None, *, request=None, reason=None):
            events.append(name)

        monkeypatch.setattr(mfa_utils, 'record_mfa_event', event)

        def refuse(mfa_data, code, recovery):
            raise HTTPException(401, 'Invalid or already used code.')

        monkeypatch.setattr(mfa_utils, 'consume_factor', refuse)
        with pytest.raises(HTTPException) as caught:
            run(mfa_utils.disable_mfa('u1', recent_session(), '000000'))
        assert caught.value.status_code == 401
        assert auth.mfa.secret == 'enc'
        assert 'auth.mfa.failed' in events


class TestTheManagementGate:
    def test_management_opens_for_volunteers(self, monkeypatch):
        monkeypatch.setattr(mfa_utils, 'get_mfa_config', fake_config(config()))
        auth = credential(secret='enc')
        monkeypatch.setattr(mfa_utils, 'limit_account', fake_limit(auth))
        monkeypatch.setattr(mfa_utils, 'record_mfa_event', silent_event)

        async def save(the_auth, mfa_data, *, revoke=False):
            return the_auth

        def consume(mfa_data, code, recovery):
            pass

        monkeypatch.setattr(mfa_utils, 'save_mfa', save)
        monkeypatch.setattr(mfa_utils, 'consume_factor', consume)

        result = run(mfa_utils.manage_mfa('u1', recent_session(), '123456', False, replace=False))
        assert len(result['recovery_codes']) == 10

    def test_management_stays_closed_when_mfa_is_off(self, monkeypatch):
        monkeypatch.setattr(mfa_utils, 'get_mfa_config', fake_config(config(self_service=False)))
        with pytest.raises(HTTPException) as caught:
            run(mfa_utils.manage_mfa('u1', recent_session(), '123456', False, replace=False))
        assert caught.value.status_code == 403


class TestTheSignInGate:
    def sign_in(self, monkeypatch, auth, the_config):
        """Drive create_signin_response with the MFA helpers faked out."""
        issued = []

        async def get_auth(user_id):
            return auth

        async def challenge(auth_arg, source, **kwargs):
            return {'next_step': 'verify'}

        async def issue(
            request, user, db=None, response=None, set_cookie=False, source='password', *, auth=None, **kwargs
        ):
            issued.append(source)
            return {'token': 'session'}

        monkeypatch.setattr(mfa_utils, 'get_auth', get_auth)
        monkeypatch.setattr(mfa_utils, 'get_mfa_config', fake_config(the_config))
        monkeypatch.setattr(mfa_utils, 'start_mfa_login', challenge)
        monkeypatch.setattr(auth_utils, 'create_session_response', issue)

        user = SimpleNamespace(archived_at=None, role='user', id='u1')
        return run(auth_utils.create_signin_response(None, user, source='password')), issued

    def test_an_enrolled_account_is_challenged_even_without_enforcement(self, monkeypatch):
        result, issued = self.sign_in(monkeypatch, credential(secret='enc'), config())
        assert result == {'next_step': 'verify'}
        assert issued == []

    def test_an_unprotected_account_signs_in_straight_through(self, monkeypatch):
        result, issued = self.sign_in(monkeypatch, credential(), config())
        assert result == {'token': 'session'}
        assert issued == ['password']

    def test_enforcement_still_gates_everyone(self, monkeypatch):
        result, issued = self.sign_in(monkeypatch, credential(), config(enforce=True))
        assert result == {'next_step': 'verify'}
        assert issued == []


class TestThePlumbing:
    def test_the_switch_is_part_of_the_admin_config(self):
        from open_webui.config import DEFAULT_CONFIG
        from open_webui.routers.auths import ADMIN_CONFIG_KEYS

        assert 'auth.mfa.allow_self_service' in DEFAULT_CONFIG
        assert ADMIN_CONFIG_KEYS['MFA_ALLOW_SELF_SERVICE'] == 'auth.mfa.allow_self_service'

    def test_the_form_defaults_to_open(self):
        # Default on: the fork's users could always enable two-factor
        # themselves, and an upgrade should not take that away silently.
        assert MfaConfigForm().MFA_ALLOW_SELF_SERVICE is True
