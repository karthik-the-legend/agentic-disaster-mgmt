"""
ui/dashboard.py — ADMS Emergency Command Centre
Rebuilt: vivid neon-on-dark palette, no broken div wrappers,
proper Streamlit rendering throughout.
"""

import asyncio
import json
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.getcwd())

# Must run before any HTTPS call — the standalone (no-API) fallback mode
# builds a CoordinatorAgent in-process, which needs TLS. See
# tools/ssl_compat.py.
from tools.ssl_compat import enable_system_cert_store

enable_system_cert_store()

import requests
import streamlit as st
import streamlit.components.v1 as components

# ─── Config ───────────────────────────────────────────────────────────────────
API_BASE = os.getenv("API_BASE", "http://localhost:8000")
PAGE_TITLE = "ADMS — Emergency Command Centre"

SEV_COLOR = {"critical": "#ff2d55", "high": "#ff9500", "medium": "#ffd60a", "low": "#30d158"}
SEV_BG = {
    "critical": "rgba(255,45,85,0.12)",
    "high": "rgba(255,149,0,0.1)",
    "medium": "rgba(255,214,10,0.08)",
    "low": "rgba(48,209,88,0.08)",
}
SEV_BORDER = {
    "critical": "rgba(255,45,85,0.4)",
    "high": "rgba(255,149,0,0.35)",
    "medium": "rgba(255,214,10,0.3)",
    "low": "rgba(48,209,88,0.3)",
}
TYPE_ICON = {
    "flood": "🌊",
    "earthquake": "🌍",
    "fire": "🔥",
    "cyclone": "🌀",
    "tsunami": "🌊",
    "landslide": "⛰️",
    "drought": "☀️",
    "unknown": "⚠️",
}

st.set_page_config(
    page_title=PAGE_TITLE, page_icon="🚨", layout="wide", initial_sidebar_state="collapsed"
)

# ─── CSS ──────────────────────────────────────────────────────────────────────
st.markdown(
    """
<style>
@import url('https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@300;400;500;600;700&family=JetBrains+Mono:wght@300;400;500;600&family=Bebas+Neue&display=swap');

#MainMenu,footer,header,[data-testid="stToolbar"],
[data-testid="stDecoration"],[data-testid="stSidebar"],
.stDeployButton{display:none!important}
.block-container{padding:0!important;max-width:100%!important}
[data-testid="stAppViewContainer"]{background:#080b14!important}
[data-testid="stVerticalBlock"]{gap:0.4rem!important}
[data-testid="column"]{padding:0 5px!important}

html,body,[class*="css"]{
    background:#080b14!important;
    color:#e2e8f8!important;
    font-family:'Space Grotesk',sans-serif!important;
}
*{box-sizing:border-box}

::-webkit-scrollbar{width:3px}
::-webkit-scrollbar-track{background:#080b14}
::-webkit-scrollbar-thumb{background:#1e2a4a;border-radius:2px}
::-webkit-scrollbar-thumb:hover{background:#3b82f6}

@keyframes pulse-dot{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.4;transform:scale(1.5)}}
@keyframes glow-text{0%,100%{text-shadow:0 0 8px rgba(59,130,246,.6)}50%{text-shadow:0 0 22px rgba(59,130,246,1),0 0 44px rgba(59,130,246,.4)}}
@keyframes slide-up{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}}
@keyframes radar{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}
@keyframes flicker{0%,100%,94%,97%{opacity:1}93%{opacity:.5}96%{opacity:.8}}

/* HEADER */
.hdr{
    background:#0d1117;
    border-bottom:2px solid #3b82f6;
    padding:0 24px;height:60px;
    display:flex;align-items:center;gap:0;
    position:relative;overflow:hidden;
}
.hdr::after{
    content:"";position:absolute;bottom:0;left:0;right:0;height:2px;
    background:#3b82f6;
}
.hdr-logo{
    font-family:'Bebas Neue',sans-serif;font-size:1.65rem;letter-spacing:.22em;
    color:#3b82f6;
    animation:glow-text 4s ease infinite,flicker 10s ease infinite;
    padding-right:22px;border-right:1px solid rgba(255,255,255,.1);
    margin-right:22px;flex-shrink:0;
}
.hdr-tag{
    font-family:'JetBrains Mono',monospace;font-size:.5rem;
    letter-spacing:.18em;text-transform:uppercase;
    color:rgba(255,255,255,.22);flex:1;line-height:1.75;
}
.hdr-chip{
    display:flex;flex-direction:column;align-items:center;
    padding:0 16px;border-left:1px solid rgba(255,255,255,.07);
    height:100%;justify-content:center;gap:3px;
}
.hdr-chip-v{font-family:'Bebas Neue',sans-serif;font-size:1.5rem;letter-spacing:.04em;line-height:1}
.hdr-chip-l{font-family:'JetBrains Mono',monospace;font-size:.4rem;letter-spacing:.22em;text-transform:uppercase;color:rgba(255,255,255,.22)}
.live-pill{
    display:flex;align-items:center;gap:5px;
    padding:5px 12px;border-radius:3px;margin-left:10px;
    border:1px solid rgba(48,209,88,.38);background:rgba(48,209,88,.08);
}
.live-dot{width:6px;height:6px;border-radius:50%;background:#30d158;animation:pulse-dot 1.6s ease infinite}
.live-txt{font-family:'Bebas Neue',sans-serif;font-size:.72rem;letter-spacing:.25em;color:#30d158}

/* SECTION LABEL */
.sec-lbl{
    font-family:'Space Grotesk',sans-serif;font-size:0.75rem;
    font-weight:700;letter-spacing:.12em;text-transform:uppercase;
    color:rgba(255,255,255,.65);
    padding:14px 0 8px;border-bottom:1px solid rgba(255,255,255,.1);
    margin-bottom:10px;display:flex;align-items:center;gap:7px;
}
.sec-accent{width:16px;height:2px;background:#3b82f6;border-radius:1px;flex-shrink:0}

/* INCIDENT CARD */
.icard{
    background:#0d1123;
    border:1px solid rgba(255,255,255,.07);border-left:3px solid;
    border-radius:4px;padding:11px 13px;margin-bottom:6px;
    animation:slide-up .25s ease both;position:relative;overflow:hidden;
}
.icard::after{
    content:"";position:absolute;top:0;right:0;width:25%;height:100%;
    background:linear-gradient(90deg,transparent,rgba(255,255,255,.012));pointer-events:none;
}
.icard-row1{display:flex;align-items:center;gap:7px;margin-bottom:5px}
.sev-tag{
    font-family:'Space Grotesk',sans-serif;font-size:0.72rem;font-weight:700;
    letter-spacing:.08em;padding:3px 9px;border-radius:4px;border:1px solid;
}
.type-tag{font-family:'Space Grotesk',sans-serif;font-size:0.72rem;font-weight:500;color:rgba(255,255,255,.5);letter-spacing:.02em}
.icard-title{font-family:'Space Grotesk',sans-serif;font-size:0.88rem;font-weight:500;color:#f1f5f9;line-height:1.42;margin-bottom:6px}
.icard-foot{display:flex;align-items:center;gap:12px}
.icard-loc{font-family:'Space Grotesk',sans-serif;font-size:0.75rem;color:rgba(255,255,255,.5);flex:1}
.icard-ts{font-family:'JetBrains Mono',monospace;font-size:0.68rem;color:rgba(255,255,255,.3)}

/* BUTTONS — large, solid, clearly readable */
.stButton>button{
    background:#1e293b!important;
    border:1px solid rgba(255,255,255,.18)!important;
    color:#ffffff!important;
    font-family:'Space Grotesk',sans-serif!important;
    font-size:0.88rem!important;
    font-weight:600!important;
    letter-spacing:.03em!important;
    text-transform:none!important;
    border-radius:6px!important;
    width:100%!important;
    padding:10px 16px!important;
    margin-bottom:6px!important;
    transition:all .18s ease!important;
    cursor:pointer!important;
    line-height:1.4!important;
}
.stButton>button:hover{
    background:#3b82f6!important;
    border-color:#3b82f6!important;
    color:#ffffff!important;
    box-shadow:0 4px 16px rgba(59,130,246,.35)!important;
    transform:translateY(-1px)!important;
}
.stButton>button:active{
    transform:translateY(0)!important;
    box-shadow:none!important;
}
/* Run pipeline button — always stands out */
.stButton>button[data-testid*="run"],
.stButton>button[kind="primary"]{
    background:linear-gradient(135deg,#3b82f6,#1d4ed8)!important;
    border:none!important;
    color:#fff!important;
    font-size:0.92rem!important;
    font-weight:700!important;
    padding:12px 20px!important;
    box-shadow:0 4px 18px rgba(59,130,246,.4)!important;
}
.stButton>button[data-testid*="run"]:hover,
.stButton>button[kind="primary"]:hover{
    background:linear-gradient(135deg,#60a5fa,#3b82f6)!important;
    box-shadow:0 6px 24px rgba(59,130,246,.55)!important;
}

/* INPUTS */
.stTextArea textarea,.stTextInput input{
    background:#0f1629!important;border:1px solid rgba(255,255,255,.2)!important;
    color:#f1f5f9!important;font-family:'Space Grotesk',sans-serif!important;
    font-size:0.9rem!important;border-radius:6px!important;
    line-height:1.6!important;
}
.stTextArea textarea:focus,.stTextInput input:focus{
    border-color:#3b82f6!important;box-shadow:0 0 0 3px rgba(59,130,246,.15)!important;
}
[data-baseweb="select"]>div{
    background:#0f1629!important;border:1px solid rgba(255,255,255,.2)!important;border-radius:6px!important;
}
[data-baseweb="select"] *{
    font-family:'Space Grotesk',sans-serif!important;
    font-size:0.85rem!important;color:rgba(255,255,255,.8)!important;
}
/* Selectbox dropdown options */
[data-baseweb="popover"] *{
    background:#0f1629!important;color:#f1f5f9!important;
    font-family:'Space Grotesk',sans-serif!important;font-size:0.85rem!important;
}

/* DATA BOX */
.dbox{background:#0d1123;border:1px solid rgba(255,255,255,.09);border-radius:6px;padding:14px 15px;margin-bottom:8px}
.dbox-lbl{
    font-family:'Space Grotesk',sans-serif;font-size:0.72rem;font-weight:700;
    letter-spacing:.1em;text-transform:uppercase;color:rgba(255,255,255,.45);
    margin-bottom:8px;display:flex;align-items:center;gap:6px;
}
.dbox-lbl::after{content:"";flex:1;height:1px;background:rgba(255,255,255,.07)}
.dbox-val{font-family:'Space Grotesk',sans-serif;font-size:0.82rem;color:rgba(255,255,255,.72);line-height:1.72}

/* SMS BOX */
.sms-box{
    background:#070a13;border:1px solid rgba(255,149,0,.32);
    border-left:3px solid #ff9500;border-radius:0 5px 5px 0;
    padding:12px 15px;font-family:'JetBrains Mono',monospace;
    font-size:0.8rem;line-height:1.75;color:#ffc86e;word-break:break-word;
}

/* METRIC GRID */
.mgrid{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px}
.mcell{background:#0d1123;border:1px solid rgba(255,255,255,.09);border-radius:6px;padding:13px 12px;text-align:center}
.mcell-v{font-family:'Bebas Neue',sans-serif;font-size:1.7rem;letter-spacing:.05em;line-height:1}
.mcell-l{font-family:'Space Grotesk',sans-serif;font-size:0.65rem;font-weight:600;letter-spacing:.1em;text-transform:uppercase;color:rgba(255,255,255,.38);margin-top:5px}

/* FACT ITEM */
.fact{display:flex;gap:9px;align-items:flex-start;padding:6px 0;border-bottom:1px solid rgba(255,255,255,.05);font-family:'Space Grotesk',sans-serif;font-size:0.8rem;color:rgba(255,255,255,.68)}
.fact:last-child{border-bottom:none}
.fact-b{color:#3b82f6;flex-shrink:0;font-weight:700}

/* RESOURCE ROW */
.rrow{display:flex;align-items:center;gap:9px;padding:7px 0;border-bottom:1px solid rgba(255,255,255,.05);font-size:0.8rem}
.rrow:last-child{border-bottom:none}
.rrow-p{font-family:'Bebas Neue',sans-serif;font-size:1.1rem;color:#ff9500;min-width:18px;line-height:1}
.rrow-n{flex:1;font-family:'Space Grotesk',sans-serif;color:rgba(255,255,255,.7);text-transform:capitalize;font-weight:500}
.rrow-q{background:rgba(255,255,255,.08);color:rgba(255,255,255,.55);padding:2px 9px;border-radius:3px;font-size:0.75rem;font-family:'JetBrains Mono',monospace}

/* AGENT ROW */
.arow{display:flex;align-items:center;gap:9px;padding:9px 12px;background:#0d1123;border:1px solid rgba(255,255,255,.08);border-radius:5px;margin-bottom:5px}
.arow-icon{font-size:1.1rem;flex-shrink:0}
.arow-name{flex:1;font-family:'Space Grotesk',sans-serif;font-size:0.82rem;font-weight:500;color:rgba(255,255,255,.75)}
.arow-dot{width:8px;height:8px;border-radius:50%;flex-shrink:0}
.dot-on{background:#30d158;box-shadow:0 0 7px rgba(48,209,88,.6)}
.dot-off{background:rgba(255,255,255,.18)}
.dot-run{background:#ff9500;box-shadow:0 0 7px rgba(255,149,0,.7);animation:pulse-dot .7s ease infinite}
.arow-t{font-family:'JetBrains Mono',monospace;font-size:0.7rem;color:rgba(255,255,255,.35)}

/* STAT ROW */
.srow{display:flex;justify-content:space-between;align-items:center;padding:7px 0;border-bottom:1px solid rgba(255,255,255,.06);font-size:0.82rem}
.srow:last-child{border-bottom:none}
.srow-k{font-family:'Space Grotesk',sans-serif;color:rgba(255,255,255,.5);font-weight:400}
.srow-v{font-family:'Space Grotesk',sans-serif;color:#f1f5f9;font-weight:600}

/* SEV BAR */
.sbar-wrap{margin-bottom:10px}
.sbar-meta{display:flex;justify-content:space-between;font-family:'Space Grotesk',sans-serif;font-size:0.78rem;font-weight:600;margin-bottom:5px}
.sbar-track{height:5px;background:rgba(255,255,255,.08);border-radius:3px}
.sbar-fill{height:100%;border-radius:3px;transition:width .45s ease}

.map-ph{
    height:400px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;
    background:#090c18;border:1px dashed rgba(59,130,246,.2);border-radius:4px;
    color:rgba(255,255,255,.12);position:relative;overflow:hidden;
}
.map-ph-ring1{position:absolute;width:180px;height:180px;border-radius:50%;border:1px solid rgba(59,130,246,.12)}
.map-ph-ring2{position:absolute;width:300px;height:300px;border-radius:50%;border:1px solid rgba(59,130,246,.07)}
.map-ph-sweep{
    position:absolute;width:180px;height:180px;border-radius:50%;
    background:conic-gradient(from 0deg,rgba(59,130,246,.18) 0deg,transparent 55deg);
    animation:radar 4s linear infinite;
}
.map-ph-icon{font-size:2.8rem;opacity:.18;z-index:1}
.map-ph-txt{font-family:'Bebas Neue',sans-serif;font-size:.7rem;letter-spacing:.35em;z-index:1;color:rgba(59,130,246,.5)}

/* OFFICIAL REPORT */
.official{font-family:'JetBrains Mono',monospace;font-size:.67rem;color:rgba(255,255,255,.45);line-height:1.85;white-space:pre-wrap;background:#060912;padding:14px;border-radius:3px;border:1px solid rgba(255,255,255,.05)}

/* EXPANDER */
[data-testid="stExpander"]{background:transparent!important;border:none!important}
.streamlit-expanderHeader{background:#0d1123!important;border:1px solid rgba(255,255,255,.07)!important;color:rgba(255,255,255,.38)!important;font-family:'JetBrains Mono',monospace!important;font-size:.62rem!important;letter-spacing:.08em!important;border-radius:3px!important}
.streamlit-expanderContent{background:#090c18!important}

[data-testid="stAlert"]{background:#0d1123!important;border-radius:3px!important;font-family:'JetBrains Mono',monospace!important;font-size:.65rem!important}
[data-testid="stSpinner"]>div{border-top-color:#00d4ff!important}
</style>
""",
    unsafe_allow_html=True,
)


# ─── Session State ────────────────────────────────────────────────────────────
def _init():
    for k, v in {
        "selected_id": None,
        "incidents": [],
        "packages": {},
        "last_sms": "",
        "processing": False,
        "api_health": {},
        "last_refresh": 0.0,
        "review_filter": "All",
        "expert_mode": False,
    }.items():
        if k not in st.session_state:
            st.session_state[k] = v


_init()


# ─── API ──────────────────────────────────────────────────────────────────────
def _get(path, timeout=5):
    try:
        r = requests.get(f"{API_BASE}{path}", timeout=timeout)
        r.raise_for_status()
        return r.json()
    except Exception:
        return None


def _post(path, body, timeout=60):
    try:
        r = requests.post(f"{API_BASE}{path}", json=body, timeout=timeout)
        r.raise_for_status()
        return r.json()
    except Exception:
        return None


def _refresh():
    d = _get("/incidents?limit=30")
    if d:
        st.session_state.incidents = d.get("incidents", [])
    st.session_state.last_refresh = time.time()


def _submit_review(iid: str, decision: str, reviewer: str, notes: str = ""):
    """
    Submit a human review decision to POST /incidents/{id}/review and
    reflect the result (broadcast_ready, requires_human_review) back into
    session state immediately, so the UI doesn't wait for a full refresh.
    """
    result = _post(
        f"/incidents/{iid}/review",
        {"reviewer": reviewer or "anonymous-reviewer", "decision": decision, "notes": notes},
    )
    if not result:
        st.error("Review submission failed — is the API backend running?")
        return
    pkg = st.session_state.packages.get(iid)
    if pkg is not None:
        pkg["broadcast_ready"] = result.get("broadcast_ready", False)
        pkg["broadcast_blockers"] = result.get("broadcast_blockers", [])
        pkg["requires_human_review"] = False
    for inc in st.session_state.incidents:
        if inc.get("id") == iid:
            inc["requires_human_review"] = False
            inc["broadcast_ready"] = result.get("broadcast_ready", False)
            inc["human_verified"] = decision == "approve"
    st.success(f"Recorded: {decision.upper()} by {reviewer or 'anonymous-reviewer'}")


def _map_html(iid):
    pkg = st.session_state.packages.get(iid, {})
    if pkg.get("map_html"):
        return pkg["map_html"]
    d = _get(f"/incidents/{iid}/map", timeout=30)
    if d and d.get("map_html"):
        pkg["map_html"] = d["map_html"]
        return d["map_html"]
    inc = pkg.get("incident")
    if not inc:
        return ""
    try:
        from config.schemas import IncidentReport
        from tools.zone_mapper import zone_from_incident
        from tools.resource_finder import find_nearest_resources
        from tools.map_generator import generate_incident_map

        incident = IncidentReport(**inc)
        if not incident.has_coordinates():
            return ""
        zone, radius = zone_from_incident(incident)
        res = find_nearest_resources(incident.lat, incident.lon, radius + 20)
        h = generate_incident_map(incident, zone, res, radius)
        pkg["map_html"] = h
        return h
    except Exception:
        return ""


def _run_manual(text, loc):
    r = _post("/process", {"text": text, "location": loc})
    if r:
        iid = r.get("incident_id", "")
        st.session_state.packages[iid] = r
        inc = r.get("incident", {})
        st.session_state.incidents.insert(
            0,
            {
                "id": iid,
                "title": inc.get("title", text[:60]),
                "disaster_type": inc.get("disaster_type", "unknown"),
                "severity": inc.get("severity", "medium"),
                "location": inc.get("location", loc),
                "lat": inc.get("lat"),
                "lon": inc.get("lon"),
                "timestamp": inc.get("timestamp", datetime.now(timezone.utc).isoformat()),
                "source": "manual",
                "alert_sms": r.get("alert_sms", ""),
                "has_map": False,
                "resources": len(r.get("resources", [])),
                "requires_human_review": r.get("requires_human_review", False),
                "review_reasons": r.get("review_reasons", []),
                "human_verified": inc.get("human_verified", False),
                "broadcast_ready": r.get("broadcast_ready", False),
            },
        )
        st.session_state.selected_id = iid
        st.session_state.last_sms = r.get("alert_sms", "")
        return True
    try:
        from agents.coordinator import CoordinatorAgent
        from tools.normalizer import normalize

        raw = {"text": text, "location": loc, "title": text[:80]}
        incident = normalize(raw, "manual")
        if not incident:
            st.error("Could not parse incident.")
            return False
        coord = CoordinatorAgent()
        pkg = asyncio.run(coord.process_incident(incident))
        if not pkg:
            return False
        pd = pkg.dict()
        iid = pkg.incident_id
        st.session_state.packages[iid] = pd
        st.session_state.incidents.insert(
            0,
            {
                "id": iid,
                "title": incident.title,
                "disaster_type": str(incident.disaster_type),
                "severity": str(incident.severity),
                "location": incident.location,
                "lat": incident.lat,
                "lon": incident.lon,
                "timestamp": incident.timestamp.isoformat(),
                "source": "manual",
                "alert_sms": pkg.alert_sms,
                "has_map": bool(pkg.map_html),
                "resources": len(pkg.resources),
                "requires_human_review": pkg.requires_human_review,
                "review_reasons": pkg.review_reasons,
                "human_verified": incident.human_verified,
                "broadcast_ready": pkg.broadcast_ready,
            },
        )
        st.session_state.selected_id = iid
        st.session_state.last_sms = pkg.alert_sms
        return True
    except Exception as e:
        st.error(f"Pipeline error: {e}")
        return False


def _load_mock():
    p = Path("data/mock_incidents.json")
    if not p.exists():
        st.error("data/mock_incidents.json not found.")
        return
    with st.spinner("Running agent pipeline on mock data…"):
        try:
            from agents.coordinator import CoordinatorAgent
            from config.schemas import IncidentReport

            raw = json.loads(p.read_text())[:5]
            incidents = [
                IncidentReport(
                    **{
                        **i,
                        "timestamp": datetime.fromisoformat(i["timestamp"].replace("Z", "+00:00")),
                    }
                )
                for i in raw
            ]
            coord = CoordinatorAgent()
            pkgs = asyncio.run(coord.process_batch(incidents))
            for pkg in pkgs:
                pd = pkg.dict()
                iid = pkg.incident_id
                st.session_state.packages[iid] = pd
                inc = pkg.incident
                st.session_state.incidents.append(
                    {
                        "id": iid,
                        "title": inc.title,
                        "disaster_type": str(inc.disaster_type),
                        "severity": str(inc.severity),
                        "location": inc.location,
                        "lat": inc.lat,
                        "lon": inc.lon,
                        "timestamp": inc.timestamp.isoformat(),
                        "source": inc.source,
                        "alert_sms": pkg.alert_sms,
                        "has_map": bool(pkg.map_html),
                        "resources": len(pkg.resources),
                        "requires_human_review": pkg.requires_human_review,
                        "review_reasons": pkg.review_reasons,
                        "human_verified": inc.human_verified,
                        "broadcast_ready": pkg.broadcast_ready,
                    }
                )
            crits = [i for i in st.session_state.incidents if i.get("severity") == "critical"]
            st.session_state.selected_id = (crits or st.session_state.incidents)[0]["id"]
        except Exception as e:
            st.error(f"Error: {e}")
            return
    st.success(f"✓ {len(pkgs)} incidents loaded")
    st.rerun()


# ─── HEADER ───────────────────────────────────────────────────────────────────
def render_header():
    h = st.session_state.api_health
    incs = st.session_state.incidents
    n = len(incs)
    nc = sum(1 for i in incs if i.get("severity") == "critical")
    nh = sum(1 for i in incs if i.get("severity") == "high")
    ok = h.get("status") == "ok"
    now = datetime.now(timezone.utc).strftime("%H:%M:%S")
    cc = "#ff2d55" if nc > 0 else "rgba(255,255,255,.28)"
    hc = "#ff9500" if nh > 0 else "rgba(255,255,255,.28)"
    # No API is the normal hosted-demo setup (the pipeline runs in-process),
    # so label it neutrally rather than as a red failure.
    ac = "#30d158" if ok else "#64d2ff"
    at = "ONLINE" if ok else "STANDALONE"
    st.markdown(
        f"""
<div class="hdr">
  <div class="hdr-logo">⬡ ADMS</div>
  <div class="hdr-tag">
    Agentic Disaster Management System<br>
    <span style="color:rgba(255,255,255,.2)">Multi-Agent Emergency Response Intelligence</span>
  </div>
  <div class="hdr-chip">
    <div class="hdr-chip-v" style="color:#ffd60a">{n}</div>
    <div class="hdr-chip-l">Incidents</div>
  </div>
  <div class="hdr-chip">
    <div class="hdr-chip-v" style="color:{cc}">{nc}</div>
    <div class="hdr-chip-l">Critical</div>
  </div>
  <div class="hdr-chip">
    <div class="hdr-chip-v" style="color:{hc}">{nh}</div>
    <div class="hdr-chip-l">High</div>
  </div>
  <div class="hdr-chip">
    <div class="hdr-chip-v" style="color:{ac};font-size:.9rem;letter-spacing:.1em">{at}</div>
    <div class="hdr-chip-l">API</div>
  </div>
  <div class="hdr-chip" style="border-right:none">
    <div class="hdr-chip-v" style="color:rgba(255,255,255,.55);font-size:.85rem">{now}</div>
    <div class="hdr-chip-l">UTC</div>
  </div>
  <div class="live-pill">
    <div class="live-dot"></div>
    <div class="live-txt">LIVE</div>
  </div>
</div>""",
        unsafe_allow_html=True,
    )


# ─── LEFT PANEL ───────────────────────────────────────────────────────────────
def render_left():
    st.markdown(
        '<div class="sec-lbl"><div class="sec-accent"></div>Incident Feed</div>',
        unsafe_allow_html=True,
    )

    c1, c2 = st.columns(2)
    with c1:
        sev_f = st.selectbox(
            "SEV",
            ["All", "critical", "high", "medium", "low"],
            label_visibility="collapsed",
            key="sev_f",
        )
    with c2:
        type_f = st.selectbox(
            "TYPE",
            ["All", "flood", "earthquake", "fire", "cyclone", "landslide"],
            label_visibility="collapsed",
            key="type_f",
        )

    review_f = st.selectbox(
        "REVIEW",
        ["All", "Pending Review", "Not Required"],
        label_visibility="collapsed",
        key="review_filter",
    )
    st.toggle("🔬 Expert mode (show provenance/observability panels)", key="expert_mode")

    b1, b2 = st.columns(2)
    with b1:
        if st.button("📂  Mock Data", use_container_width=True, key="k_mock"):
            _load_mock()
    with b2:
        if st.button("↻  Refresh", use_container_width=True, key="k_ref"):
            st.session_state.api_health = _get("/health") or {}
            _refresh()
            st.rerun()

    st.markdown("<div style='height:4px'></div>", unsafe_allow_html=True)

    incs = st.session_state.incidents
    n_pending = sum(1 for i in incs if i.get("requires_human_review"))
    if n_pending:
        st.markdown(
            f"""<div style="background:rgba(255,45,85,.1);border:1px solid #ff2d55;border-radius:6px;
                        padding:6px 12px;margin-bottom:8px;font-family:'Space Grotesk',sans-serif;
                        font-size:0.76rem;color:#ff2d55;font-weight:700">
                ⚑ {n_pending} incident{"s" if n_pending != 1 else ""} pending review
            </div>""",
            unsafe_allow_html=True,
        )

    filtered = [
        i
        for i in incs
        if (sev_f == "All" or i.get("severity") == sev_f)
        and (type_f == "All" or i.get("disaster_type") == type_f)
        and (
            review_f == "All"
            or (review_f == "Pending Review" and i.get("requires_human_review"))
            or (review_f == "Not Required" and not i.get("requires_human_review"))
        )
    ]

    if not filtered:
        st.markdown(
            """
<div style="text-align:center;padding:32px 16px;
            border:1px dashed rgba(59,130,246,.2);border-radius:6px;
            color:rgba(255,255,255,.5);font-family:'Space Grotesk',sans-serif;
            font-size:0.82rem;line-height:2.2">
  <div style="font-size:2.2rem;margin-bottom:8px">📡</div>
  No incidents detected<br>
  <span style="color:rgba(255,255,255,.32);font-size:0.75rem">
    Load mock data or trigger manually below
  </span>
</div>""",
            unsafe_allow_html=True,
        )
    else:
        n = len(filtered)
        st.markdown(
            f'<div style="font-family:\'Space Grotesk\',sans-serif;font-size:0.75rem;font-weight:600;color:rgba(255,255,255,.45);margin-bottom:6px">{n} RECORD{"S" if n!=1 else ""} FOUND</div>',
            unsafe_allow_html=True,
        )
        for inc in filtered:
            iid = inc.get("id", "")
            sev = inc.get("severity", "low")
            dtype = inc.get("disaster_type", "unknown")
            title = inc.get("title", "Unknown")
            loc = inc.get("location", "")
            ts = inc.get("timestamp", "")[:16].replace("T", " ")
            sel = st.session_state.selected_id == iid
            sc = SEV_COLOR.get(sev, "#888")
            sbg = SEV_BG.get(sev, "transparent")
            ti = TYPE_ICON.get(dtype, "⚠️")
            sel_style = (
                "box-shadow:0 0 0 2px rgba(59,130,246,.4);background:#111827;" if sel else ""
            )
            review_badge = (
                '<span class="sev-tag" style="color:#ff2d55;border-color:#ff2d5535;'
                'background:rgba(255,45,85,.1)">⚑ REVIEW</span>'
                if inc.get("requires_human_review") else ""
            )
            st.markdown(
                f"""
<div class="icard" style="border-left-color:{sc};{sel_style}">
  <div class="icard-row1">
    <span class="sev-tag" style="color:{sc};border-color:{sc}35;background:{sbg}">{sev.upper()}</span>
    <span class="type-tag">{ti} {dtype}</span>
    {review_badge}
  </div>
  <div class="icard-title">{title[:75]}{"…" if len(title)>75 else ""}</div>
  <div class="icard-foot">
    <span class="icard-loc">📍 {loc[:28]}</span>
    <span class="icard-ts">{ts}</span>
  </div>
</div>""",
                unsafe_allow_html=True,
            )
            lbl = "▶ VIEWING" if sel else "SELECT"
            if st.button(lbl, key=f"s_{iid}", use_container_width=True):
                st.session_state.selected_id = iid
                st.rerun()

    # Manual trigger
    st.markdown(
        """
<div style="height:10px"></div>
<div class="sec-lbl"><div class="sec-accent"></div>Manual Pipeline Trigger</div>
<div style="font-family:'Space Grotesk',sans-serif;font-size:0.82rem;
            color:rgba(255,255,255,.5);margin-bottom:8px;line-height:1.5">
  Run any raw alert text through all 5 agents
</div>""",
        unsafe_allow_html=True,
    )

    txt = st.text_area(
        "Alert",
        height=100,
        label_visibility="collapsed",
        key="trigger_text",
        placeholder="Paste raw disaster alert…\n\nE.g. 7.2 magnitude earthquake near Delhi, multiple buildings collapsed, 200,000 residents at risk",
    )
    loc = st.text_input(
        "Loc",
        label_visibility="collapsed",
        key="trigger_loc",
        placeholder="Location hint — e.g. Delhi, India",
    )
    can = bool(str(txt or "").strip()) and not st.session_state.processing
    if st.button("⚡  RUN AGENT PIPELINE", disabled=not can, use_container_width=True, key="k_run"):
        st.session_state.processing = True
        with st.spinner("Running 5 agents in parallel…"):
            ok = _run_manual(str(txt).strip(), str(loc).strip())
        st.session_state.processing = False
        if ok:
            st.success("✓ Pipeline complete")
            st.rerun()

    if st.session_state.last_sms:
        sms = st.session_state.last_sms
        st.markdown(
            f"""
<div style="margin-top:10px">
  <div style="font-family:'Space Grotesk',sans-serif;font-size:0.75rem;font-weight:700;
              letter-spacing:.08em;text-transform:uppercase;color:rgba(255,255,255,.45);margin-bottom:6px">
    📱 Generated SMS Alert
  </div>
  <div class="sms-box">{sms}</div>
  <div style="font-family:'JetBrains Mono',monospace;font-size:0.7rem;
              color:rgba(255,255,255,.3);text-align:right;margin-top:4px">
    {len(sms)} / 160 chars
  </div>
</div>""",
            unsafe_allow_html=True,
        )


# ─── CENTRE PANEL ─────────────────────────────────────────────────────────────
_CONF_COLOR = {"high": "#30d158", "moderate": "#ffd60a", "low": "#ff9500", "unknown": "#6b7280"}


def _render_trust_panel(pkg: dict):
    """
    V2 — surfaces provenance, confidence, and human-review status so AI
    outputs are never presented as more certain than they are.
    """
    requires_review = pkg.get("requires_human_review", False)
    review_reasons = pkg.get("review_reasons", []) or []
    confidence = pkg.get("confidence") or {}
    pop = pkg.get("population_estimate")
    sev_assess = pkg.get("severity_assessment")

    iid = pkg.get("incident_id", "")

    if requires_review:
        reasons_txt = ", ".join(r.replace("_", " ").title() for r in review_reasons)
        st.markdown(
            f"""
<div style="background:rgba(255,45,85,.1);border:1px solid #ff2d55;border-radius:6px;
            padding:10px 14px;margin-bottom:6px;font-family:'Space Grotesk',sans-serif">
  <span style="color:#ff2d55;font-weight:700;font-size:0.82rem">⚑ REQUIRES HUMAN REVIEW</span>
  <div style="color:rgba(255,255,255,.6);font-size:0.76rem;margin-top:4px">{reasons_txt}</div>
</div>""",
            unsafe_allow_html=True,
        )
        reviewer = st.text_input(
            "Reviewer name", value="", key=f"reviewer_{iid}", placeholder="Your name/role"
        )
        rc1, rc2 = st.columns(2)
        with rc1:
            if st.button("✓ Approve", key=f"approve_{iid}", use_container_width=True):
                _submit_review(iid, "approve", reviewer)
                st.rerun()
        with rc2:
            if st.button("✗ Reject", key=f"reject_{iid}", use_container_width=True):
                _submit_review(iid, "reject", reviewer)
                st.rerun()
        st.markdown("<div style='height:6px'></div>", unsafe_allow_html=True)
    else:
        st.markdown(
            """
<div style="background:rgba(48,209,88,.08);border:1px solid rgba(48,209,88,.4);border-radius:6px;
            padding:8px 14px;margin-bottom:10px;font-family:'Space Grotesk',sans-serif;
            color:#30d158;font-size:0.76rem;font-weight:600">
  ✓ No automatic review triggers tripped — still an AI draft, not a verified fact.
</div>""",
            unsafe_allow_html=True,
        )

    broadcast_ready = pkg.get("broadcast_ready", False)
    broadcast_blockers = pkg.get("broadcast_blockers", []) or []
    claim_val = pkg.get("claim_validation")
    if broadcast_blockers or claim_val:
        blockers_txt = ", ".join(b.replace("_", " ").title() for b in broadcast_blockers)
        unsupported = (claim_val or {}).get("unsupported_numbers") or []
        unsupported_txt = (
            f' Unsupported figures: {", ".join(unsupported)}.' if unsupported else ""
        )
        st.markdown(
            f"""
<div style="background:rgba(107,114,128,.1);border:1px solid rgba(255,255,255,.15);border-radius:6px;
            padding:8px 14px;margin-bottom:10px;font-family:'Space Grotesk',sans-serif;font-size:0.74rem">
  <span style="color:{'#30d158' if broadcast_ready else '#6b7280'};font-weight:700">
    {'✓ BROADCAST-READY' if broadcast_ready else '🔒 NOT BROADCAST-READY (draft only)'}
  </span>
  <div style="color:rgba(255,255,255,.5);margin-top:3px">{blockers_txt}{unsupported_txt}</div>
</div>""",
            unsafe_allow_html=True,
        )

    if sev_assess:
        label = str(sev_assess.get("severity_source", "unknown")).replace("-", " ").title()
        badge_color = "#ff2d55" if sev_assess.get("severity_source") == "conflict-authoritative-kept" else "#3b82f6"
        notes = sev_assess.get("notes") or []
        notes_html = "".join(f'<div style="margin-top:2px">• {n}</div>' for n in notes)
        st.markdown(
            f"""
<div class="dbox">
  <div class="dbox-lbl">Severity Provenance</div>
  <div style="font-family:'Space Grotesk',sans-serif;font-size:0.78rem;color:rgba(255,255,255,.7)">
    Final: <b>{str(sev_assess.get('final_severity','?')).upper()}</b>
    &nbsp;|&nbsp; Source-derived: {str(sev_assess.get('source_derived_severity','?')).upper()}
    &nbsp;|&nbsp; AI-inferred: {str(sev_assess.get('ai_inferred_severity') or '—').upper()}
    &nbsp;|&nbsp; <span style="color:{badge_color};font-weight:700">{label}</span>
  </div>
  <div style="font-size:0.72rem;color:rgba(255,255,255,.45);margin-top:4px">{notes_html}</div>
</div>""",
            unsafe_allow_html=True,
        )

    geo_prov = pkg.get("geospatial_provenance")
    if geo_prov:
        gconf = geo_prov.get("confidence", "unknown")
        gcolor = _CONF_COLOR.get(gconf, "#6b7280")
        loc_src = str(geo_prov.get("location_source", "unresolved")).replace("_", " ").title()
        boundary_note = (
            "OFFICIAL BOUNDARY" if geo_prov.get("is_official_boundary")
            else "geometric approximation, not an official hazard boundary"
        )
        st.markdown(
            f"""
<div class="dbox">
  <div class="dbox-lbl">Geospatial Provenance</div>
  <div style="font-family:'Space Grotesk',sans-serif;font-size:0.78rem;color:rgba(255,255,255,.7)">
    Method: {str(geo_prov.get('method','?')).replace('_',' ')}
    &nbsp;|&nbsp; Location precision: <span style="color:{gcolor};font-weight:700">{loc_src} ({str(gconf).upper()})</span>
  </div>
  <div style="font-size:0.72rem;color:rgba(255,255,255,.4);margin-top:4px">{boundary_note}</div>
</div>""",
            unsafe_allow_html=True,
        )

    vuln = pkg.get("vulnerability")
    if vuln:
        st.markdown(
            f"""
<div class="dbox">
  <div class="dbox-lbl">Vulnerability Layer</div>
  <div style="font-family:'Space Grotesk',sans-serif;font-size:0.78rem;color:rgba(255,255,255,.7)">
    Nearby hospitals: {vuln.get('nearby_hospitals',0)}
    &nbsp;|&nbsp; Nearby NDRF bases: {vuln.get('nearby_ndrf_bases',0)}
  </div>
  <div style="font-size:0.72rem;color:rgba(255,255,255,.4);margin-top:4px">
    Demographics (age distribution, care facilities, etc.): {vuln.get('demographic_data_status','UNAVAILABLE')}
  </div>
</div>""",
            unsafe_allow_html=True,
        )

    plugin_warnings = pkg.get("plugin_validation_warnings") or []
    aftereffects = pkg.get("plugin_aftereffects") or []
    if plugin_warnings or aftereffects:
        warn_html = "".join(f'<div style="margin-top:2px">⚠ {w}</div>' for w in plugin_warnings)
        after_html = ", ".join(aftereffects) if aftereffects else "—"
        st.markdown(
            f"""
<div class="dbox">
  <div class="dbox-lbl">Plugin Checks</div>
  <div style="font-size:0.74rem;color:#ffd60a">{warn_html}</div>
  <div style="font-size:0.72rem;color:rgba(255,255,255,.5);margin-top:4px">
    Secondary hazards to monitor: {after_html}
  </div>
</div>""",
            unsafe_allow_html=True,
        )

    if pop:
        pconf = pop.get("confidence", "unknown")
        pcolor = _CONF_COLOR.get(pconf, "#6b7280")
        st.markdown(
            f"""
<div class="dbox">
  <div class="dbox-lbl">Population Estimate — NOT census data</div>
  <div style="font-family:'Space Grotesk',sans-serif;font-size:0.78rem;color:rgba(255,255,255,.7)">
    ~{pop.get('estimated_population', '?'):,} people
    &nbsp;|&nbsp; Confidence: <span style="color:{pcolor};font-weight:700">{str(pconf).upper()}</span>
    &nbsp;|&nbsp; Error margin: ±{pop.get('error_margin_pct', '?')}%
  </div>
  <div style="font-size:0.72rem;color:rgba(255,255,255,.4);margin-top:4px">
    Method: {pop.get('method', '?')} — {pop.get('data_source', '')}
  </div>
</div>""",
            unsafe_allow_html=True,
        )

    timeline = (pkg.get("incident") or {}).get("timeline") or []
    if timeline:
        rows = "".join(
            f"""<div style="display:flex;gap:8px;padding:3px 0;font-size:0.72rem;
                    font-family:'JetBrains Mono',monospace;color:rgba(255,255,255,.55)">
              <span style="color:rgba(255,255,255,.3);white-space:nowrap">
                {str(ev.get('timestamp',''))[11:19]}
              </span>
              <span style="color:#3b82f6;font-weight:600">{ev.get('event','').replace('_',' ')}</span>
              <span>{ev.get('detail','')}</span>
            </div>"""
            for ev in timeline
        )
        st.markdown(
            f'<div class="dbox"><div class="dbox-lbl">Incident Timeline</div>{rows}</div>',
            unsafe_allow_html=True,
        )

    if confidence:
        dims = [
            ("Source", confidence.get("source_confidence", "unknown")),
            ("Classification", confidence.get("classification_confidence", "unknown")),
            ("Geospatial", confidence.get("geospatial_confidence", "unknown")),
            ("Population", confidence.get("population_confidence", "unknown")),
            ("Resources", confidence.get("resource_confidence", "unknown")),
        ]
        chips = "".join(
            f"""<span style="display:inline-block;margin:2px 6px 2px 0;padding:3px 9px;
                border-radius:10px;font-size:0.68rem;font-family:'JetBrains Mono',monospace;
                background:rgba(255,255,255,.06);border:1px solid {_CONF_COLOR.get(v, '#6b7280')};
                color:{_CONF_COLOR.get(v, '#6b7280')}">{label}: {str(v).upper()}</span>"""
            for label, v in dims
        )
        st.markdown(
            f'<div class="dbox"><div class="dbox-lbl">Confidence Breakdown — separate per dimension</div>{chips}</div>',
            unsafe_allow_html=True,
        )

    # Expert mode gates purely technical/debug detail only — never any
    # actual uncertainty or safety signal (those always render above,
    # regardless of this toggle; see "never hide uncertainty").
    executions = pkg.get("agent_executions") or []
    if executions and st.session_state.get("expert_mode"):
        rows = "".join(
            f"""<div style="display:flex;gap:10px;padding:3px 0;font-size:0.72rem;
                    font-family:'JetBrains Mono',monospace;color:rgba(255,255,255,.55)">
              <span style="color:{'#30d158' if e.get('success') else '#ff2d55'};min-width:14px">
                {'✓' if e.get('success') else '✗'}
              </span>
              <span style="color:#3b82f6;min-width:110px">{e.get('agent','?')}</span>
              <span style="color:rgba(255,255,255,.35)">{e.get('model') or '—'}</span>
              <span>{e.get('duration_s','?')}s</span>
            </div>"""
            for e in executions
        )
        st.markdown(
            f'<div class="dbox"><div class="dbox-lbl">Agent Execution Trace</div>{rows}</div>',
            unsafe_allow_html=True,
        )


def render_centre():
    sel_id = st.session_state.selected_id
    incs = st.session_state.incidents
    pkgs = st.session_state.packages

    st.markdown(
        '<div class="sec-lbl"><div class="sec-accent"></div>Impact Map</div>',
        unsafe_allow_html=True,
    )

    if not sel_id:
        st.markdown(
            """
<div class="map-ph">
  <div class="map-ph-ring1"></div><div class="map-ph-ring2"></div>
  <div class="map-ph-sweep"></div>
  <div class="map-ph-icon">🗺</div>
  <div class="map-ph-txt">Awaiting incident selection</div>
  <div style="font-family:'Space Grotesk',sans-serif;font-size:0.82rem;
              color:rgba(255,255,255,.28);letter-spacing:.05em;z-index:1">
    Select from feed or trigger pipeline
  </div>
</div>""",
            unsafe_allow_html=True,
        )
        return

    sel = next((i for i in incs if i.get("id") == sel_id), None)
    if not sel:
        st.warning("Incident not found.")
        return

    sev = sel.get("severity", "medium")
    dtype = sel.get("disaster_type", "unknown")
    title = sel.get("title", "")
    loc = sel.get("location", "")
    sc = SEV_COLOR.get(sev, "#888")
    sbg = SEV_BG.get(sev, "transparent")
    sbr = SEV_BORDER.get(sev, "#888")
    ti = TYPE_ICON.get(dtype, "⚠️")

    st.markdown(
        f"""
<div style="background:#0d1117;border:1px solid rgba(255,255,255,.1);
            border-bottom:none;border-radius:6px 6px 0 0;
            padding:10px 16px;display:flex;align-items:center;gap:10px">
  <span style="font-size:1.2rem">{ti}</span>
  <span style="font-family:'Space Grotesk',sans-serif;font-weight:600;
               font-size:0.9rem;color:#f1f5f9;flex:1">
    {title[:68]}{"…" if len(title)>68 else ""}
  </span>
  <span style="font-family:'Space Grotesk',sans-serif;font-size:0.78rem;color:rgba(255,255,255,.45)">📍 {loc}</span>
  <span style="font-family:'Space Grotesk',sans-serif;font-size:0.78rem;font-weight:700;
               color:{sc};padding:4px 12px;border:1px solid {sbr};border-radius:4px;background:{sbg}">
    {sev.upper()}
  </span>
</div>""",
        unsafe_allow_html=True,
    )

    with st.spinner(""):
        mh = _map_html(sel_id)
    if mh:
        components.html(mh, height=410, scrolling=False)
    else:
        st.markdown(
            """
<div style="height:410px;background:#090c18;border:1px solid rgba(255,255,255,.08);
            border-radius:0 0 4px 4px;display:flex;flex-direction:column;
            align-items:center;justify-content:center;gap:10px;
            color:rgba(255,255,255,.18);font-family:'JetBrains Mono',monospace;
            font-size:.62rem;letter-spacing:.15em;text-transform:uppercase">
  <div style="font-size:2.2rem;opacity:.2">🗺</div>
  Map unavailable — no coordinates
</div>""",
            unsafe_allow_html=True,
        )

    st.markdown("<div style='height:8px'></div>", unsafe_allow_html=True)
    st.markdown(
        '<div class="sec-lbl"><div class="sec-accent"></div>Incident Intelligence</div>',
        unsafe_allow_html=True,
    )

    pkg = pkgs.get(sel_id, {})
    if not pkg:
        st.info("Process this incident through the pipeline to see full intelligence.")
        return

    summ = pkg.get("summary") or {}
    classif = pkg.get("classification") or {}
    resources = pkg.get("resources", [])
    sms = pkg.get("alert_sms", "")
    social = pkg.get("alert_social", "")
    official = pkg.get("alert_official", "")
    duration = pkg.get("pipeline_duration_seconds", "?")
    radius = pkg.get("affected_radius_km", "?")

    summary_text = summ.get("summary", "") if isinstance(summ, dict) else ""
    facts = summ.get("key_facts", []) if isinstance(summ, dict) else []
    conf = float(classif.get("confidence", 0)) if isinstance(classif, dict) else 0
    cc2 = "#30d158" if conf >= 0.75 else "#ffd60a" if conf >= 0.5 else "#ff2d55"

    st.markdown(
        f"""
<div class="mgrid">
  <div class="mcell">
    <div class="mcell-v" style="color:#3b82f6">{str(dtype).upper()}</div>
    <div class="mcell-l">Disaster Type</div>
  </div>
  <div class="mcell">
    <div class="mcell-v" style="color:{sc}">{sev.upper()}</div>
    <div class="mcell-l">Severity</div>
  </div>
  <div class="mcell">
    <div class="mcell-v" style="color:{cc2}">{round(conf*100)}%</div>
    <div class="mcell-l">AI Confidence</div>
  </div>
  <div class="mcell">
    <div class="mcell-v" style="color:#ff9500">{radius}</div>
    <div class="mcell-l">Radius (km) — estimated</div>
  </div>
</div>""",
        unsafe_allow_html=True,
    )

    _render_trust_panel(pkg)

    if summary_text:
        st.markdown(
            f"""
<div class="dbox">
  <div class="dbox-lbl">AI Summary</div>
  <div style="font-family:Georgia,serif;font-style:italic;font-size:0.88rem;
              color:rgba(255,255,255,.72);line-height:1.85">{summary_text}</div>
  <div style="text-align:right;margin-top:8px;font-family:'Space Grotesk',sans-serif;
              font-size:0.72rem;color:rgba(255,255,255,.35)">⏱ {duration}s pipeline</div>
</div>""",
            unsafe_allow_html=True,
        )

    c1, c2 = st.columns(2)
    with c1:
        if facts:
            fh = "".join(f'<div class="fact"><span class="fact-b">›</span>{f}</div>' for f in facts)
            st.markdown(
                f'<div class="dbox"><div class="dbox-lbl">Key Facts</div>{fh}</div>',
                unsafe_allow_html=True,
            )
    with c2:
        if resources:
            rh = ""
            for r in resources[:6]:
                if isinstance(r, dict):
                    nm = r.get("resource_type", "?").replace("_", " ").title()
                    qt = r.get("quantity", "?")
                    pr = r.get("priority", "?")
                else:
                    nm, qt, pr = str(r), "?", "?"
                rh += f'<div class="rrow"><span class="rrow-p">{pr}</span><span class="rrow-n">{nm}</span><span class="rrow-q">×{qt}</span></div>'
            st.markdown(
                f'<div class="dbox"><div class="dbox-lbl">Deployed Resources</div>{rh}</div>',
                unsafe_allow_html=True,
            )

    citations = pkg.get("rag_citations") or []
    rag_conf = pkg.get("rag_confidence", "unknown")
    if citations or rag_conf != "unknown":
        if citations:
            rows = "".join(
                f"""<div style="padding:4px 0;font-size:0.72rem;font-family:'JetBrains Mono',monospace;
                        color:rgba(255,255,255,.55);border-bottom:1px solid rgba(255,255,255,.05)">
                  <span style="color:#3b82f6;font-weight:600">{c.get('source','?')}</span>
                  &nbsp;· similarity {round(c.get('similarity',0)*100)}%
                  &nbsp;· <span style="color:rgba(255,255,255,.4)">{c.get('snippet','')[:90]}</span>
                </div>"""
                for c in citations
            )
        else:
            rows = (
                '<div style="font-size:0.74rem;color:rgba(255,255,255,.4)">'
                "No supporting historical precedent found — recommendation is not evidence-grounded."
                "</div>"
            )
        conf_color = _CONF_COLOR.get(rag_conf, "#6b7280")
        st.markdown(
            f"""<div class="dbox"><div class="dbox-lbl">RAG Evidence
                <span style="float:right;color:{conf_color}">{str(rag_conf).upper()}</span></div>{rows}</div>""",
            unsafe_allow_html=True,
        )

    if sms:
        st.markdown(
            f"""
<div style="margin-bottom:8px">
  <div style="font-family:'Space Grotesk',sans-serif;font-size:0.78rem;font-weight:700;
              letter-spacing:.08em;text-transform:uppercase;color:rgba(255,255,255,.45);margin-bottom:6px">
    📱 SMS Alert — {len(sms)} chars
  </div>
  <div class="sms-box">{sms}</div>
</div>""",
            unsafe_allow_html=True,
        )

    if social:
        st.markdown(
            f'<div class="dbox"><div class="dbox-lbl">🐦 Social Alert</div><div class="dbox-val">{social}</div></div>',
            unsafe_allow_html=True,
        )

    if official:
        with st.expander("📄 Official Bulletin"):
            st.markdown(f'<div class="official">{official}</div>', unsafe_allow_html=True)

    d = pkg.get("ai_disclaimer", "")
    if d:
        st.markdown(
            f"<div style=\"font-family:'Space Grotesk',sans-serif;font-size:0.72rem;color:rgba(255,255,255,.32);text-align:center;margin-top:10px\">{d}</div>",
            unsafe_allow_html=True,
        )


# ─── RIGHT PANEL ──────────────────────────────────────────────────────────────
def render_right():
    h = st.session_state.api_health
    incs = st.session_state.incidents
    pkgs = st.session_state.packages
    is_proc = st.session_state.processing
    ok = h.get("status") == "ok"
    stored = h.get("incidents_stored", len(pkgs))
    last_ts = h.get("timestamp", "")
    last_fmt = last_ts[11:19] if len(last_ts) >= 19 else "—"
    ac = "#30d158" if ok else "#64d2ff"
    at = "ONLINE" if ok else "STANDALONE"

    st.markdown(
        '<div class="sec-lbl"><div class="sec-accent"></div>Agent Pipeline</div>',
        unsafe_allow_html=True,
    )
    agents = [
        ("📰", "Source Aggregator", "~1.2s"),
        ("🔧", "Normalizer", "~0.1s"),
        ("📝", "Summarizer", "~3.8s"),
        ("🔍", "Classifier", "~3.6s"),
        ("📦", "Resource Allocator", "~5.2s"),
        ("📢", "Alert Generator", "~2.1s"),
    ]
    status = "ready" if (ok or len(pkgs) > 0) else "idle"
    ah = ""
    for icon, name, avg in agents:
        dc = "dot-run" if is_proc else ("dot-on" if status == "ready" else "dot-off")
        ah += f'<div class="arow"><span class="arow-icon">{icon}</span><span class="arow-name">{name}</span><span class="arow-dot {dc}"></span><span class="arow-t">{avg}</span></div>'
    st.markdown(ah, unsafe_allow_html=True)

    st.markdown(
        '<div class="sec-lbl" style="margin-top:14px"><div class="sec-accent"></div>System Status</div>',
        unsafe_allow_html=True,
    )
    st.markdown(
        f"""
<div class="dbox">
  <div class="srow"><span class="srow-k">API Backend</span>
    <span class="srow-v" style="color:{ac};font-weight:700;font-size:0.85rem;letter-spacing:.05em">{at}</span></div>
  <div class="srow"><span class="srow-k">Incidents stored</span><span class="srow-v">{stored}</span></div>
  <div class="srow"><span class="srow-k">Session cache</span><span class="srow-v">{len(pkgs)}</span></div>
  <div class="srow"><span class="srow-k">WS connections</span><span class="srow-v">{h.get("ws_connections",0)}</span></div>
  <div class="srow" style="border:none"><span class="srow-k">Last check</span><span class="srow-v">{last_fmt}</span></div>
</div>""",
        unsafe_allow_html=True,
    )

    st.markdown(
        '<div class="sec-lbl" style="margin-top:14px"><div class="sec-accent"></div>Quick Actions</div>',
        unsafe_allow_html=True,
    )
    if st.button("↻  Refresh Incidents", use_container_width=True, key="r_ref"):
        st.session_state.api_health = _get("/health") or {}
        _refresh()
        st.rerun()
    st.markdown("<div style='height:3px'></div>", unsafe_allow_html=True)
    if st.button("🗑  Clear Session", use_container_width=True, key="r_clr"):
        st.session_state.incidents = []
        st.session_state.packages = {}
        st.session_state.selected_id = None
        st.session_state.last_sms = ""
        st.rerun()

    if incs:
        st.markdown(
            '<div class="sec-lbl" style="margin-top:14px"><div class="sec-accent"></div>Severity Breakdown</div>',
            unsafe_allow_html=True,
        )
        total = len(incs) or 1
        bh = ""
        for s in ["critical", "high", "medium", "low"]:
            n = sum(1 for i in incs if i.get("severity") == s)
            pct = round(n / total * 100)
            col = SEV_COLOR[s]
            bh += f"""
<div class="sbar-wrap">
  <div class="sbar-meta">
    <span style="color:{col}">{s.upper()}</span>
    <span style="color:rgba(255,255,255,.55)">{n} · {pct}%</span>
  </div>
  <div class="sbar-track">
    <div class="sbar-fill" style="width:{pct}%;background:{col};box-shadow:0 0 8px {col}55"></div>
  </div>
</div>"""
        st.markdown(f'<div class="dbox">{bh}</div>', unsafe_allow_html=True)

    smss = [i.get("alert_sms", "") for i in incs[:3] if i.get("alert_sms")]
    if smss:
        st.markdown(
            '<div class="sec-lbl" style="margin-top:14px"><div class="sec-accent"></div>Latest SMS Alerts</div>',
            unsafe_allow_html=True,
        )
        for s in smss:
            st.markdown(
                f'<div class="sms-box" style="margin-bottom:6px;font-size:0.78rem">{s}</div>',
                unsafe_allow_html=True,
            )

    if not ok:
        st.markdown(
            """
<div style="margin-top:12px;background:rgba(100,210,255,.06);
            border:1px solid rgba(100,210,255,.25);border-radius:6px;
            padding:12px 14px;font-family:'Space Grotesk',sans-serif;
            font-size:0.8rem;color:rgba(190,230,255,.85);line-height:1.75">
  <span style="color:#64d2ff;font-weight:700">ℹ Standalone mode</span><br>
  The agent pipeline runs inside this dashboard — no separate backend
  needed. Click <b>Mock Data</b> or paste an alert to try it.<br>
  <span style="color:rgba(255,255,255,.4);font-size:0.72rem">Optional REST/WebSocket API:
  <code style="background:rgba(255,255,255,.07);padding:1px 6px;border-radius:3px;color:rgba(190,230,255,.7)">uvicorn api.main:app --port 8000</code></span>
</div>""",
            unsafe_allow_html=True,
        )

    lr = st.session_state.last_refresh
    lrs = datetime.fromtimestamp(lr, tz=timezone.utc).strftime("%H:%M:%S UTC") if lr else "Never"
    st.markdown(
        f"""
<div style="margin-top:14px;padding-top:10px;border-top:1px solid rgba(255,255,255,.07);
            font-family:'Space Grotesk',sans-serif;font-size:0.72rem;
            color:rgba(255,255,255,.3);line-height:1.9">
  Last sync: {lrs}<br>ADMS v1.0.0 · Day 24<br>AI outputs require human verification
</div>""",
        unsafe_allow_html=True,
    )


# ─── MAIN ─────────────────────────────────────────────────────────────────────
def main():
    if not st.session_state.api_health:
        st.session_state.api_health = _get("/health") or {}
    if not st.session_state.incidents and st.session_state.api_health.get("status") == "ok":
        _refresh()

    render_header()
    st.markdown("<div style='height:8px'></div>", unsafe_allow_html=True)

    cl, cc, cr = st.columns([1, 2.2, 1], gap="small")
    with cl:
        render_left()
    with cc:
        render_centre()
    with cr:
        render_right()


if __name__ == "__main__":
    main()
