"""Inspect live OAuth Worker compatibility without disclosing code or bindings."""

from __future__ import annotations

import json
import os
import re
import sys
from email.parser import BytesParser
from email.policy import default as email_policy
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, build_opener

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "cloudflare-control"))
from cloudflare import AuditError
from cloudflare import get as audited_get
from serverspace_deploy import Cloudflare, SafeError

TARGET = "/workers/scripts/t-invest-mcp-proxy"
CHECK = (
    "list_upstream_tool_names",
    "list_allowed_market_tools",
    "call_market_tool",
    "pc_status",
    "vps_status",
    "serverspace_list_servers",
    "function createServer",
    "function createServer(",
    "return server;",
    "registerTool(",
    "SERVERSPACE_SERVICE",
    "SERVERSPACE_ENABLED",
)


def raw_content(path):
    account = os.environ["CLOUDFLARE_ACCOUNT_ID"]
    token = os.environ["CLOUDFLARE_API_TOKEN"]
    if not re.fullmatch(r"[0-9a-fA-F]{32}", account):
        raise SafeError("INVALID_ACCOUNT")
    url = "https://api.cloudflare.com/client/v4/accounts/" + account + path
    opener = build_opener()
    req = Request(url, method="GET", headers={"Authorization": "Bearer " + token, "Accept": "*/*"})
    try:
        with opener.open(req, timeout=20) as res:
            declared = int(res.headers.get("Content-Length", "0") or "0")
            print(
                json.dumps(
                    {
                        "stage": "oauth_caller_audit",
                        "phase": "content_headers",
                        "bytes_declared": declared,
                        "multipart": res.headers.get("Content-Type", "")
                        .lower()
                        .startswith("multipart/"),
                    }
                ),
                flush=True,
            )
            data = res.read(160000001)
            if len(data) > 160000000:
                raise SafeError("SOURCE_TOO_LARGE")
            return (
                data,
                res.headers.get("Content-Type", ""),
                res.headers.get("CF-Worker-Main-Module-Part", ""),
            )
    except HTTPError as exc:
        print(
            json.dumps(
                {
                    "stage": "oauth_caller_audit",
                    "phase": "script_api",
                    "route": "content_v2" if path.endswith("/content/v2") else "script",
                    "http": exc.code,
                }
            ),
            flush=True,
        )
        return None
    except (URLError, TimeoutError):
        raise SafeError("SOURCE_NETWORK_ERROR") from None


def audit():
    Cloudflare()  # Retain configuration validation.
    print('{"stage":"oauth_caller_audit","phase":"deployments"}', flush=True)
    ds = audited_get(
        os.environ["CLOUDFLARE_ACCOUNT_ID"],
        os.environ["CLOUDFLARE_API_TOKEN"],
        "t-invest-mcp-proxy",
        "/deployments",
    )
    ds = ds.get("deployments") if isinstance(ds, dict) else ds
    if not isinstance(ds, list) or not ds:
        raise SafeError("CALLER_DEPLOYMENT_MISSING")
    active = next(
        (v.get("version_id") for v in ds[0].get("versions", []) if v.get("percentage") == 100), None
    )
    if not isinstance(active, str):
        raise SafeError("CALLER_ACTIVE_UNKNOWN")
    print('{"stage":"oauth_caller_audit","phase":"settings"}', flush=True)
    settings = audited_get(
        os.environ["CLOUDFLARE_ACCOUNT_ID"],
        os.environ["CLOUDFLARE_API_TOKEN"],
        "t-invest-mcp-proxy",
        "/settings",
    )
    print(
        json.dumps(
            {
                "stage": "oauth_caller_audit",
                "phase": "legacy_settings",
                "keys": sorted(settings.keys()),
            }
        ),
        flush=True,
    )
    bindings = settings.get("bindings") or []
    names = {b.get("name") for b in bindings if isinstance(b, dict)}
    types = {b.get("name"): b.get("type") for b in bindings if isinstance(b, dict)}
    runtime = settings.get("script_runtime") or {}
    print('{"stage":"oauth_caller_audit","phase":"content"}', flush=True)
    response = raw_content(TARGET + "/content/v2") or raw_content(TARGET)
    if response is None:
        raise SafeError("SOURCE_READ_UNAVAILABLE")
    source, source_type, main_header = response
    # Count source markers directly: the dedicated-Worker decoder enforces a
    # small per-module limit intended for the tiny VPS bridge, not the OAuth bundle.
    body = source
    module_count = (
        source.count(b"Content-Disposition:") if source_type.startswith("multipart/") else 1
    )
    if not body:
        raise SafeError("CALLER_SOURCE_UNKNOWN")
    parts = []
    if source_type.startswith("multipart/"):
        message = BytesParser(policy=email_policy).parsebytes(
            b"MIME-Version: 1.0\r\nContent-Type: "
            + source_type.encode("ascii")
            + b"\r\n\r\n"
            + source
        )
        for part in message.iter_parts():
            content = part.get_payload(decode=True) or b""
            parts.append(
                {
                    "name": part.get_param("name", header="content-disposition") or "",
                    "js": "javascript" in part.get_content_type(),
                    "bytes": len(content),
                    "create_server": content.count(b"function createServer("),
                    "return_server": content.count(b"return server;"),
                    "list_allowed": content.count(b"list_allowed_market_tools"),
                    "vps_status": content.count(b"vps_status"),
                    "source_map": part.get_content_type() == "application/source-map",
                }
            )
    runtime_settings = raw_content(TARGET + "/script-settings")
    if runtime_settings:
        payload = json.loads(runtime_settings[0])
        payload = (
            payload.get("result") if isinstance(payload, dict) and "result" in payload else payload
        )
        if not isinstance(payload, dict):
            raise SafeError("SCRIPT_SETTINGS_INVALID")
        exports = payload.get("exports") or {}
        print(
            json.dumps(
                {
                    "stage": "oauth_caller_audit",
                    "phase": "runtime_metadata",
                    "keys": sorted(payload.keys()),
                    "named_exports": {
                        k: v.get("type") for k, v in exports.items() if isinstance(v, dict)
                    },
                    "flags_present": bool(payload.get("compatibility_flags")),
                    "compatibility_date_present": bool(payload.get("compatibility_date")),
                },
                sort_keys=True,
            ),
            flush=True,
        )
    versions_response = raw_content(TARGET + "/versions?per_page=10")
    if versions_response:
        vp = json.loads(versions_response[0])
        vp = vp.get("result") if isinstance(vp, dict) and "result" in vp else vp
        versions = vp.get("items", vp.get("versions", [])) if isinstance(vp, dict) else vp
        print(
            json.dumps(
                {
                    "stage": "oauth_caller_audit",
                    "phase": "versions",
                    "version_count": len(versions) if isinstance(versions, list) else -1,
                    "active_in_list": any(
                        x.get("id") == active for x in versions if isinstance(x, dict)
                    )
                    if isinstance(versions, list)
                    else False,
                    "active_is_latest": bool(
                        isinstance(versions, list) and versions and versions[0].get("id") == active
                    ),
                }
            ),
            flush=True,
        )
        if isinstance(versions, list) and versions:
            selected = next(
                (x for x in versions if isinstance(x, dict) and x.get("id") == active), versions[0]
            )
            if isinstance(selected, dict) and isinstance(selected.get("id"), str):
                details_response = raw_content(TARGET + "/versions/" + selected["id"])
                if details_response:
                    dp = json.loads(details_response[0])
                    dp = dp.get("result") if isinstance(dp, dict) and "result" in dp else dp
                    resources = dp.get("resources", {}) if isinstance(dp, dict) else {}
                    meta = resources.get("script_runtime", {})
                    print(
                        json.dumps(
                            {
                                "stage": "oauth_caller_audit",
                                "phase": "version_detail",
                                "export_types": {
                                    k: v.get("type")
                                    for k, v in (meta.get("exports") or {}).items()
                                    if isinstance(v, dict)
                                },
                                "compatibility_date_present": bool(meta.get("compatibility_date")),
                                "compatibility_flags_count": len(
                                    meta.get("compatibility_flags") or []
                                ),
                            }
                        ),
                        flush=True,
                    )
    # Read safe routing metadata only; never disclose device IDs, HMACs or secrets.
    route = next(
        (
            b.get("text") or b.get("value")
            for b in bindings
            if isinstance(b, dict) and b.get("name") == "VPS_AGENT_ROUTE"
        ),
        None,
    )
    print(
        json.dumps(
            {
                "stage": "oauth_caller_audit",
                "phase": "vps_routing",
                "selected_route": route if route in ("legacy", "dedicated") else "unset_or_other",
                "vps_service_present": "VPS_AGENT_SERVICE" in names,
                "dedicated_hmac_binding_present": "VPS_AGENT_DEDICATED_HMAC_SECRET" in names,
                "legacy_hmac_binding_present": "VPS_AGENT_HMAC_SECRET" in names,
                "vps_device_id_binding_present": "VPS_AGENT_DEVICE_ID" in names,
            },
            sort_keys=True,
        ),
        flush=True,
    )
    # Dedicated Worker WSS readiness is independent of Serverspace inventory.
    dedicated_settings = audited_get(
        os.environ["CLOUDFLARE_ACCOUNT_ID"],
        os.environ["CLOUDFLARE_API_TOKEN"],
        "babit-vps-bridge",
        "/settings",
    )
    dedicated_bindings = dedicated_settings.get("bindings") or []
    dedicated_names = {b.get("name") for b in dedicated_bindings if isinstance(b, dict)}
    enabled_item = next(
        (
            b
            for b in dedicated_bindings
            if isinstance(b, dict) and b.get("name") == "VPS_AGENT_ENABLED"
        ),
        {},
    )
    enabled_value = enabled_item.get("text") or enabled_item.get("value")
    print(
        json.dumps(
            {
                "stage": "oauth_caller_audit",
                "phase": "dedicated_wss_readiness",
                "vps_agent_enabled": enabled_value == "true",
                "vps_agent_enabled_var_present": "VPS_AGENT_ENABLED" in dedicated_names,
                "device_id_binding_present": "VPS_AGENT_DEVICE_ID" in dedicated_names,
                "device_secret_binding_present": "VPS_AGENT_DEVICE_SECRET" in dedicated_names,
                "hmac_secret_binding_present": "VPS_AGENT_HMAC_SECRET" in dedicated_names,
                "relay_binding_present": "VPS_AGENT_RELAY" in dedicated_names,
            },
            sort_keys=True,
        ),
        flush=True,
    )
    # Confirm the named admin entrypoint actually exists in the ACTIVE
    # dedicated version. Service binding presence alone is insufficient.
    dd = audited_get(
        os.environ["CLOUDFLARE_ACCOUNT_ID"],
        os.environ["CLOUDFLARE_API_TOKEN"],
        "babit-vps-bridge",
        "/deployments",
    )
    dr = dd.get("deployments") if isinstance(dd, dict) else dd
    if not isinstance(dr, list) or not dr:
        raise SafeError("DEDICATED_DEPLOYMENT_MISSING")
    dv = next(
        (v.get("version_id") for v in dr[0].get("versions", []) if v.get("percentage") == 100), None
    )
    if not isinstance(dv, str):
        raise SafeError("DEDICATED_VERSION_UNKNOWN")
    detail = raw_content("/workers/scripts/babit-vps-bridge/versions/" + dv)
    if detail is None:
        raise SafeError("DEDICATED_VERSION_LOOKUP_UNAVAILABLE")
    dmeta = json.loads(detail[0])
    dmeta = dmeta.get("result", {}) if isinstance(dmeta, dict) else {}
    dexports = ((dmeta.get("resources") or {}).get("script_runtime") or {}).get("exports") or {}
    print(
        json.dumps(
            {
                "stage": "oauth_caller_audit",
                "phase": "dedicated_named_exports",
                "vps_admin_entrypoint_live": dexports.get("VpsAdminEntrypoint", {}).get("type")
                == "worker",
                "serverspace_entrypoint_live": dexports.get(
                    "ServerspaceReadOnlyEntrypoint", {}
                ).get("type")
                == "worker",
                "vps_relay_export_live": ("VpsAgentRelay" in dexports),
            },
            sort_keys=True,
        ),
        flush=True,
    )
    dedicated_content = raw_content("/workers/scripts/babit-vps-bridge/content/v2")
    if dedicated_content is None:
        raise SafeError("DEDICATED_SOURCE_UNAVAILABLE")
    dsbytes = dedicated_content[0]
    print(
        json.dumps(
            {
                "stage": "oauth_caller_audit",
                "phase": "dedicated_admin_source",
                "admin_class_marker_present": b"VpsAdminEntrypoint" in dsbytes,
                "private_admin_fetch_marker_present": b"privateAdminFetch" in dsbytes,
                "admin_status_path_marker_present": b"/v1/vps/status" in dsbytes,
                "serverspace_class_marker_present": b"ServerspaceReadOnlyEntrypoint" in dsbytes,
            },
            sort_keys=True,
        ),
        flush=True,
    )
    # A disabled workers.dev route would prevent the Linux WSS client
    # reaching dedicated Worker even if private admin RPC is correctly bound.
    for script in ("babit-vps-bridge", "t-invest-mcp-proxy"):
        route = raw_content("/workers/scripts/" + script + "/subdomain")
        if route is None:
            print(
                json.dumps(
                    {
                        "stage": "oauth_caller_audit",
                        "phase": "workers_dev_route",
                        "worker": script,
                        "result": "unavailable",
                    }
                ),
                flush=True,
            )
            continue
        value = json.loads(route[0])
        value = value.get("result") if isinstance(value, dict) and "result" in value else value
        if not isinstance(value, dict):
            raise SafeError("SUBDOMAIN_SCHEMA")
        print(
            json.dumps(
                {
                    "stage": "oauth_caller_audit",
                    "phase": "workers_dev_route",
                    "worker": script,
                    "enabled": value.get("enabled") is True,
                    "previews_enabled": value.get("previews_enabled") is True,
                },
                sort_keys=True,
            ),
            flush=True,
        )
    flags = {}
    for key in ("PC_AGENT_ENABLED", "VPS_AGENT_ENABLED", "SERVERSPACE_ENABLED"):
        b = next((x for x in bindings if isinstance(x, dict) and x.get("name") == key), None)
        flags[key] = "true" if b and (b.get("text") or b.get("value")) == "true" else "not_true"
    print(
        json.dumps(
            {
                "stage": "oauth_caller_audit",
                "result": "inspected",
                "multipart_part_hints": module_count,
                "raw_content_bytes": len(body),
                "parts": parts,
                "known_bindings_present": {
                    k: k in names
                    for k in (
                        "OAUTH_KV",
                        "GOOGLE_CLIENT_ID",
                        "GOOGLE_CLIENT_SECRET",
                        "COOKIE_ENCRYPTION_KEY",
                        "ALLOWED_GOOGLE_EMAIL",
                        "TINVEST_TOKEN",
                        "PC_AGENT_RELAY",
                        "VPS_AGENT_RELAY",
                        "SERVERSPACE_SERVICE",
                    )
                },
                "service_binding_kind": types.get("SERVERSPACE_SERVICE", "absent"),
                "flags": flags,
                "named_exports": sorted((runtime.get("exports") or {}).keys()),
                "anchors": {s: body.count(s.encode()) for s in CHECK},
            },
            sort_keys=True,
        )
    )


if __name__ == "__main__":
    try:
        audit()
    except (SafeError, AuditError) as exc:
        raw = str(exc)
        code = raw if re.fullmatch(r"[A-Za-z0-9_:-]{2,72}", raw) else "cloudflare_api_error"
        print(json.dumps({"stage": "oauth_caller_audit", "result": "blocked", "code": code}))
        raise SystemExit(3) from None

# Audit rerun after Cloudflare content-and-binding update (no production writes).
