from __future__ import annotations

import asyncio
import logging
import re

import aiohttp
from fastapi import APIRouter, Depends, HTTPException, Request
from open_webui.constants import ERROR_MESSAGES
from open_webui.env import (
    AIOHTTP_CLIENT_SESSION_SSL,
    BYPASS_MODEL_ACCESS_CONTROL,
)
from open_webui.internal.db import get_async_db
from open_webui.models.access_grants import AccessGrants
from open_webui.models.config import Config
from open_webui.models.groups import Groups
from open_webui.models.models import Models
from open_webui.models.users import UserModel
from open_webui.utils.auth import get_verified_user
from open_webui.utils.cache import cached
from open_webui.utils.headers import get_headers_and_cookies
from open_webui.utils.json_codec import JSONCodec
from open_webui.utils.session_pool import cleanup_response, get_session

log = logging.getLogger(__name__)

router = APIRouter()

# How often a chat's server status may be re-probed. The panel refreshes every
# few seconds; this is the floor below which the backend refuses to hammer a
# local server for a panel nobody is looking at. Short on purpose: the whole
# point is that it says something now, not last week.
PROBE_TTL_SECONDS = 5.0
# How long a probe may take before it is counted as unreachable. A server
# that needs longer than this is not "up" for the purposes of a status panel.
PROBE_TIMEOUT_SECONDS = 4.0

_PROBE_TIMEOUT = aiohttp.ClientTimeout(total=PROBE_TIMEOUT_SECONDS)


async def _resolve_connections(model_id: str, request: Request, user: UserModel):
    """Where the model named *model_id* is served from, through the same registry the chat uses.

    Returns a list of (kind, url, api_config) tuples — one per backend that
    lists the model — or an empty list when the model is not served locally.
    A remote provider (api.openai.com and friends) resolves to nothing here:
    there is no server of ours to look at.
    """
    if not model_id:
        return []

    registry = getattr(request.app.state, 'MODELS', None) or {}
    entry = registry.get(model_id)
    if not entry:
        return []

    connections = []

    if entry.get('ollama'):
        values = await Config.get_many('ollama.enable', 'ollama.base_urls', 'ollama.api_configs')
        if values.get('ollama.enable'):
            base_urls = values.get('ollama.base_urls') or []
            api_configs = values.get('ollama.api_configs') or {}
            for idx in entry.get('urls') or []:
                try:
                    url = base_urls[idx]
                except IndexError:
                    continue
                api_config = api_configs.get(str(idx), api_configs.get(url, {}))
                connections.append(('ollama', url, api_config))
        return connections

    if entry.get('openai'):
        values = await Config.get_many(
            'openai.enable', 'openai.api_base_urls', 'openai.api_keys', 'openai.api_configs'
        )
        if values.get('openai.enable'):
            base_urls = values.get('openai.api_base_urls') or []
            api_configs = values.get('openai.api_configs') or {}
            try:
                idx = int(entry.get('urlIdx', 0))
            except (TypeError, ValueError):
                idx = 0
            try:
                url = base_urls[idx]
            except IndexError:
                return connections
            api_config = api_configs.get(str(idx), api_configs.get(url, {}))
            if api_config.get('enable', True):
                connections.append(('openai', url, api_config))
        return connections

    return connections


def _strip_api_suffix(url: str) -> str:
    """The server root for a base URL that may carry an /v1-style suffix.

    The longest suffix is tried first: "/api/v1" ends with "/v1", and
    stripping the shorter one would leave "/api" behind as part of the root.
    """
    root = url.rstrip('/')
    for suffix in ('/api/v1', '/api/v0', '/v1'):
        if root.endswith(suffix):
            return root[: -len(suffix)]
    return root


async def _probe_json(
    request: Request,
    user: UserModel,
    url: str,
    path: str,
    api_config: dict,
    key: str | None = None,
):
    """GET *path* on *url* with the same auth the model requests use. None on any failure."""
    try:
        session = await get_session()
        headers, cookies = await get_headers_and_cookies(request, url, key, api_config, user=user)
        async with session.get(
            f'{url}{path}',
            headers=headers,
            cookies=cookies,
            ssl=AIOHTTP_CLIENT_SESSION_SSL,
            timeout=_PROBE_TIMEOUT,
        ) as r:
            if r.status != 200:
                await cleanup_response(r)
                return None
            return await r.json(loads=JSONCodec.loads)
    except Exception as exc:
        log.debug('Server probe %s%s failed: %s', url, path, exc)
        return None


# ---------------------------------------------------------------------------
# Ollama
# ---------------------------------------------------------------------------


async def _probe_ollama(request: Request, user: UserModel, url: str, api_config: dict) -> dict:
    """Ollama's own view of what is resident: /api/ps says what is loaded."""
    ps = await _probe_json(request, user, url, '/api/ps', api_config, key=api_config.get('key'))
    if ps is None:
        return {'kind': 'ollama', 'reachable': False, 'models': []}

    models = []
    for m in ps.get('models') or []:
        name = m.get('name') or m.get('model')
        if not name:
            continue
        models.append(
            {
                'name': name,
                'sizeVram': m.get('size_vram'),
                'size': m.get('size'),
                'quantization': m.get('quantization_level') or m.get('details', {}).get('quantization_level'),
                'parameterSize': m.get('details', {}).get('parameter_size'),
                'expiresAt': m.get('expires_at'),
            }
        )
    return {'kind': 'ollama', 'reachable': True, 'models': models}


# ---------------------------------------------------------------------------
# vLLM / llama.cpp / LM Studio — the OpenAI-compatible local servers
# ---------------------------------------------------------------------------


def _parse_prometheus(text: str) -> dict[str, dict[str, float]]:
    """The handful of Prometheus families the server status cares about.

    Parses the text exposition format just far enough: the labelled samples
    of the gauges and counters in *wanted*, nothing else. Comments, HELP and
    TYPE lines, histograms and summaries are skipped; a status panel does not
    need a metrics database, it needs a few numbers. Sample lines look like

        vllm:num_requests_running{model_name="x",} 3
        vllm:num_requests_waiting 0 1718900000.123

    so the name runs to the first "{" or space, and the value is the first
    field after the closing "}" or the name.
    """
    wanted = {
        'vllm:gpu_cache_usage_perc',
        'vllm:cpu_cache_usage_perc',
        'vllm:num_requests_running',
        'vllm:num_requests_waiting',
        'vllm:prompt_tokens_total',
        'vllm:generation_tokens_total',
        'llamacpp:requests_processing',
        'llamacpp:requests_deferred',
        'llamacpp:kv_cache_usage_ratio',
        'llamacpp:tokens_predicted_total',
        'llamacpp:tokens_evaluated_total',
    }
    series: dict[str, dict[str, float]] = {}
    label_re = re.compile(r'([a-zA-Z_][a-zA-Z0-9_]*)="((?:[^"\\]|\\.)*)"')
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith('#'):
            continue
        brace = line.find('{')
        space = line.find(' ')
        if brace != -1 and (space == -1 or brace < space):
            name = line[:brace]
            closing = line.find('}', brace)
            if closing == -1:
                continue
            labels = {
                match.group(1): match.group(2).replace('\\"', '"').replace('\\\\', '\\')
                for match in label_re.finditer(line[brace + 1 : closing])
            }
            remainder = line[closing + 1 :].strip()
        else:
            if space == -1:
                continue
            name = line[:space]
            labels = {}
            remainder = line[space + 1 :].strip()
        value_part = remainder.split()[0] if remainder else ''
        try:
            value = float(value_part)
        except ValueError:
            continue
        if name not in wanted:
            continue
        key = '|'.join(f'{k}={v}' for k, v in sorted(labels.items()))
        series.setdefault(name, {}).setdefault(key, value)
    return series


def _sum(series: dict[str, dict[str, float]]) -> float | None:
    if not series:
        return None
    return sum(series.values())


def _max(series: dict[str, dict[str, float]]) -> float | None:
    if not series:
        return None
    return max(series.values())


def _extract_vllm(series: dict[str, dict[str, float]]) -> dict:
    """The live-server numbers vLLM's /metrics exposes.

    gpu_cache_usage_perc is the KV-cache occupancy 0..1 — the direct
    counterpart of Ollama's resident-model list and the thing that decides
    whether the next request will queue. Running and waiting counts say how
    busy the queue is; the token counters are the server's own tally of what
    it has served, which is the ground truth the frontend's estimates
    compare against when the panel is open.
    """
    running = _sum(series.get('vllm:num_requests_running'))
    waiting = _sum(series.get('vllm:num_requests_waiting'))
    cache = _max(series.get('vllm:gpu_cache_usage_perc')) or _max(series.get('vllm:cpu_cache_usage_perc'))
    return {
        'running': int(running) if running is not None else None,
        'waiting': int(waiting) if waiting is not None else None,
        'kvCacheUsage': round(cache, 4) if cache is not None else None,
        'promptTokens': int(_sum(series.get('vllm:prompt_tokens_total')) or 0) or None,
        'generationTokens': int(_sum(series.get('vllm:generation_tokens_total')) or 0) or None,
    }


def _extract_llamacpp(series: dict[str, dict[str, float]]) -> dict:
    """The live-server numbers llama.cpp's /metrics exposes, when it exposes any.

    Newer builds publish request counts and a KV-cache ratio under the
    llamacpp: prefix; older ones publish none, and the panel then says only
    that the server is up — which /metrics itself already proves.
    """
    processing = _sum(series.get('llamacpp:requests_processing'))
    deferred = _sum(series.get('llamacpp:requests_deferred'))
    kv = _max(series.get('llamacpp:kv_cache_usage_ratio'))
    return {
        'running': int(processing) if processing is not None else None,
        'waiting': int(deferred) if deferred is not None else None,
        'kvCacheUsage': round(kv, 4) if kv is not None else None,
        'promptTokens': int(_sum(series.get('llamacpp:tokens_evaluated_total')) or 0) or None,
        'generationTokens': int(_sum(series.get('llamacpp:tokens_predicted_total')) or 0) or None,
    }


async def _probe_openai_server(request: Request, user: UserModel, url: str, api_config: dict) -> dict:
    """An OpenAI-compatible local server's own health, read from its own endpoints.

    llama.cpp answers /props and may answer /metrics; vLLM answers /metrics;
    LM Studio answers /api/v1/models with loaded-state annotations. Each is
    tried, and the first one that answers wins — a server that only knows
    one of them still shows up, as simply "up", rather than as unknown.
    """
    provider = (api_config.get('provider') or '').lower()
    root = _strip_api_suffix(url)

    result = {'kind': 'openai', 'provider': provider or None, 'reachable': False}

    if provider == 'llama.cpp':
        props = await _probe_json(request, user, root, '/props', api_config, key=api_config.get('key'))
        if props is not None:
            result['reachable'] = True
            result['model'] = props.get('model_path') or props.get('model') or None
            # The default sample count and context the server will actually use,
            # so the panel can say what the model is configured for, not just that it is loaded.
            result['defaultGenerationConfig'] = {
                key: props[key]
                for key in ('n_ctx', 'n_predict', 'temp')
                if isinstance(props.get(key), (int, float))
            } or None
        metrics = await _probe_json(request, user, root, '/metrics', api_config, key=api_config.get('key'))
        if metrics:
            text = metrics if isinstance(metrics, str) else ''
            if not text:
                try:
                    # Some builds answer with JSON-wrapped metrics text.
                    text = metrics.get('data', '') if isinstance(metrics, dict) else ''
                except AttributeError:
                    text = ''
            if text:
                result.update(_extract_llamacpp(_parse_prometheus(str(text))))
                result['reachable'] = True
        return result

    if provider == 'lmstudio':
        listing = await _probe_json(request, user, root, '/api/v1/models', api_config, key=api_config.get('key'))
        if listing is not None:
            result['reachable'] = True
            loaded = [
                entry.get('id')
                for entry in (listing.get('data') or [])
                if isinstance(entry, dict) and entry.get('state') == 'loaded'
            ]
            result['models'] = loaded
        return result

    # vLLM and everything else OpenAI-compatible: /metrics is the probe.
    metrics = await _probe_json(request, user, root, '/metrics', api_config, key=api_config.get('key'))
    if metrics is not None:
        text = metrics if isinstance(metrics, str) else ''
        if isinstance(metrics, dict):
            text = metrics.get('data', '') or ''
        result['reachable'] = True
        result.update(_extract_vllm(_parse_prometheus(str(text))))
    return result


@cached(ttl=PROBE_TTL_SECONDS, key_builder=lambda _func, model_id: f'server_status_{model_id}')
async def _server_status(model_id: str, request: Request, user_id: str) -> dict:
    """The live-server status of the model named *model_id*, or None when it is not locally served."""
    user = await UserModel.get_user_by_id(user_id)
    if not user:
        return None

    connections = await _resolve_connections(model_id, request, user)
    if not connections:
        return None

    results = await asyncio.gather(
        *(_probe_one(request, user, kind, url, api_config) for kind, url, api_config in connections),
        return_exceptions=True,
    )

    servers = []
    for result in results:
        if isinstance(result, BaseException):
            log.debug('Server probe raised for %s: %s', model_id, result)
            continue
        servers.append(result)

    if not servers:
        return {'modelId': model_id, 'reachable': False, 'servers': []}

    reachable = any(server.get('reachable') for server in servers)
    return {'modelId': model_id, 'reachable': reachable, 'servers': servers}


async def _probe_one(request: Request, user: UserModel, kind: str, url: str, api_config: dict) -> dict:
    if kind == 'ollama':
        status = await _probe_ollama(request, user, url, api_config)
    else:
        status = await _probe_openai_server(request, user, url, api_config)
    # The URL stays here: the panel may show which server answered, but the
    # response that leaves this gate never carries it.
    status.pop('url', None)
    return status


@router.get('/status/{model_id}')
async def get_server_status(
    request: Request,
    model_id: str,
    user=Depends(get_verified_user),
) -> dict:
    """What the server behind *model_id* says about itself right now.

    The panel in the context indicator shows this: what is resident, how full
    the KV cache is, how deep the request queue runs. It is the only place
    the chat can see the server it is talking to — everything else the panel
    shows is counted here, in the browser.
    """
    # The same per-model read gate the chat itself enforces: a model the user
    # may not ask anything of, they may not ask the state of either.
    if not BYPASS_MODEL_ACCESS_CONTROL and user.role != 'admin':
        model_info = await Models.get_model_by_id(model_id)
        if model_info:
            async with get_async_db() as db:
                user_group_ids = {
                    group.id
                    for group in await Groups.get_groups_by_member_id(
                        user.id, include_inherited=True, db=db
                    )
                }
            if not (
                user.id == model_info.user_id
                or await AccessGrants.has_access(
                    user_id=user.id,
                    resource_type='model',
                    resource_id=model_info.id,
                    permission='read',
                    user_group_ids=user_group_ids,
                )
            ):
                raise HTTPException(status_code=403, detail=ERROR_MESSAGES.ACCESS_PROHIBITED)

    status = await _server_status(model_id, request, user.id)
    if status is None:
        raise HTTPException(status_code=404, detail=ERROR_MESSAGES.MODEL_NOT_FOUND(model_id))
    return status
