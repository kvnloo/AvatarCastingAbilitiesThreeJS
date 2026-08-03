"""Mirror selected Hermes approvals without owning the decision."""
import json
import os
import re
import time
from pathlib import Path
from tempfile import NamedTemporaryFile


def register(ctx):
    sessions = set(os.environ.get('STUDIO_REVIEW_SESSIONS', '').splitlines()) - {''}
    if not sessions:
        return
    from agent.redact import redact_approval_display
    from tools.approval import list_gateway_approvals

    root = Path(os.environ.get('STUDIO_REVIEW_DIR') or Path.home() / '.local/share/studio-review')
    directory = root / 'approvals'

    def target(kind, request_id, session_key):
        if kind == 'approval' and session_key in sessions and re.fullmatch('[a-f0-9]{32}', request_id):
            return directory / f'{request_id}.json'
        return None

    def requested(kind, request_id, session_key, prompt, **_):
        path = target(kind, request_id, session_key)
        if path is None or not prompt:
            return
        def redacted(value):
            return redact_approval_display(str(value or ''), force=True)
        matches = [item for item in list_gateway_approvals(session_key) if redacted(item.get('command')) == prompt]
        if len(matches) != 1:
            return
        item = matches[0]
        ttl = int(min(900, item.get('timeout_s') or 90))
        card = {
            'until': int(time.time() * 1000) + ttl * 1000,
            'what': prompt[:1540] + (' … See the original prompt for the full command.' if len(prompt) > 1540 else ''),
            'why': redacted(item.get('description'))[:1600] or 'Hermes paused this operation for review.',
            'risk': 'Hermes flagged this action. The dashboard has not assessed its effects.',
            'undo': 'No rollback was supplied. Check the original prompt before deciding.',
            'choices': 'Answer in voice or Telegram using the choices in the original prompt.',
        }
        root.mkdir(parents=True, mode=0o700, exist_ok=True)
        directory.mkdir(mode=0o700, exist_ok=True)
        if directory.is_symlink() or directory.stat().st_mode & 0o077:
            return
        now = time.time()
        for old in directory.glob('*.json'):
            if re.fullmatch('[a-f0-9]{32}\\.json', old.name) and now - old.lstat().st_mtime > 900:
                old.unlink(missing_ok=True)
        with NamedTemporaryFile('w', dir=directory, delete=False) as handle:
            try:
                json.dump(card, handle)
                handle.close()
                os.replace(handle.name, path)
            finally:
                Path(handle.name).unlink(missing_ok=True)

    def resolved(kind, request_id, session_key, **_):
        path = target(kind, request_id, session_key)
        if path is not None and not directory.is_symlink():
            path.unlink(missing_ok=True)

    ctx.register_hook('on_human_input_request', requested)
    ctx.register_hook('on_human_input_resolved', resolved)
