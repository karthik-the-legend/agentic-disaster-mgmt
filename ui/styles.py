# ui/styles.py

DASHBOARD_CSS = """
<style>
/* ── Reset & Base ─────────────────────────────────────────── */
* { box-sizing: border-box; margin: 0; padding: 0; }

html, body, [data-testid="stAppViewContainer"] {
    background-color: #0a0c14 !important;
    color: #e8eaf0 !important;
    font-family: 'Courier New', monospace !important;
}

/* Hide Streamlit default chrome */
#MainMenu, footer, header,
[data-testid="stToolbar"],
[data-testid="stDecoration"] { display: none !important; }

/* ── Main content area ────────────────────────────────────── */
[data-testid="stMain"] > div:first-child {
    padding-top: 0.5rem !important;
}
.block-container {
    padding: 0.75rem 1rem !important;
    max-width: 100% !important;
}

/* ── Header Banner ────────────────────────────────────────── */
.adms-header {
    background: linear-gradient(135deg, #0d1117 0%, #111624 50%, #0a0c14 100%);
    border: 1px solid #e08a20;
    border-radius: 6px;
    padding: 0.75rem 1.5rem;
    margin-bottom: 1rem;
    display: flex;
    align-items: center;
    justify-content: space-between;
}
.adms-header h1 {
    font-size: 1.3rem;
    font-weight: 700;
    color: #e08a20;
    letter-spacing: 0.12em;
    text-transform: uppercase;
}
.adms-header .subtitle {
    font-size: 0.7rem;
    color: #6b7280;
    letter-spacing: 0.08em;
    margin-top: 2px;
}
.live-indicator {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.75rem;
    color: #22c55e;
    font-weight: 600;
}
.live-dot {
    width: 8px;
    height: 8px;
    background: #22c55e;
    border-radius: 50%;
    animation: pulse 1.5s infinite;
}
@keyframes pulse {
    0%, 100% { opacity: 1; transform: scale(1); }
    50%       { opacity: 0.4; transform: scale(1.3); }
}

/* ── Section headers ──────────────────────────────────────── */
.panel-title {
    font-size: 0.65rem;
    font-weight: 700;
    color: #6b7280;
    letter-spacing: 0.15em;
    text-transform: uppercase;
    border-bottom: 1px solid #1e2535;
    padding-bottom: 0.4rem;
    margin-bottom: 0.75rem;
}

/* ── Severity Badges ──────────────────────────────────────── */
.badge {
    display: inline-block;
    padding: 2px 8px;
    border-radius: 3px;
    font-size: 0.65rem;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
}
.badge-critical { background: #7f1d1d; color: #fca5a5; border: 1px solid #ef4444; }
.badge-high     { background: #78350f; color: #fcd34d; border: 1px solid #f59e0b; }
.badge-medium   { background: #1e3a5f; color: #93c5fd; border: 1px solid #3b82f6; }
.badge-low      { background: #14532d; color: #86efac; border: 1px solid #22c55e; }

/* ── Incident Cards ───────────────────────────────────────── */
.incident-card {
    background: #111624;
    border: 1px solid #1e2535;
    border-left: 3px solid #374151;
    border-radius: 4px;
    padding: 0.65rem 0.75rem;
    margin-bottom: 0.5rem;
    cursor: pointer;
    transition: border-color 0.15s, background 0.15s;
}
.incident-card:hover {
    background: #151b2d;
    border-color: #e08a20;
}
.incident-card.selected {
    background: #141a2e;
    border-left-color: #e08a20;
    border-color: #e08a2055;
}
.incident-card.critical { border-left-color: #ef4444; }
.incident-card.high     { border-left-color: #f59e0b; }
.incident-card.medium   { border-left-color: #3b82f6; }
.incident-card.low      { border-left-color: #22c55e; }

.card-title {
    font-size: 0.8rem;
    font-weight: 600;
    color: #e8eaf0;
    margin-bottom: 0.3rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.card-meta {
    font-size: 0.65rem;
    color: #6b7280;
    display: flex;
    gap: 0.5rem;
    align-items: center;
    flex-wrap: wrap;
}
.card-location { color: #9ca3af; }
.card-time     { color: #4b5563; }

/* ── Stat Cards ───────────────────────────────────────────── */
.stat-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.5rem;
    margin-bottom: 1rem;
}
.stat-card {
    background: #111624;
    border: 1px solid #1e2535;
    border-radius: 4px;
    padding: 0.6rem 0.75rem;
    text-align: center;
}
.stat-value {
    font-size: 1.6rem;
    font-weight: 700;
    color: #e08a20;
    line-height: 1;
}
.stat-label {
    font-size: 0.6rem;
    color: #6b7280;
    text-transform: uppercase;
    letter-spacing: 0.1em;
    margin-top: 3px;
}

/* ── Alert text boxes ─────────────────────────────────────── */
.alert-box {
    background: #0d1117;
    border: 1px solid #1e2535;
    border-radius: 4px;
    padding: 0.65rem 0.75rem;
    font-size: 0.75rem;
    color: #9ca3af;
    line-height: 1.5;
    margin-bottom: 0.5rem;
    word-break: break-word;
    white-space: pre-wrap;
}
.alert-box-label {
    font-size: 0.6rem;
    color: #4b5563;
    text-transform: uppercase;
    letter-spacing: 0.1em;
    margin-bottom: 3px;
}

/* ── Resource Table ───────────────────────────────────────── */
.resource-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 0.35rem 0;
    border-bottom: 1px solid #1e2535;
    font-size: 0.72rem;
}
.resource-row:last-child { border-bottom: none; }
.resource-name { color: #d1d5db; text-transform: capitalize; }
.resource-qty  { color: #e08a20; font-weight: 700; min-width: 30px; text-align: right; }
.resource-pri  { font-size: 0.6rem; padding: 1px 5px; border-radius: 2px; }
.pri-1 { background: #7f1d1d; color: #fca5a5; }
.pri-2 { background: #78350f; color: #fcd34d; }
.pri-3 { background: #1e3a5f; color: #93c5fd; }
.pri-4 { background: #1a2e1a; color: #86efac; }

/* ── Key facts list ───────────────────────────────────────── */
.fact-item {
    display: flex;
    align-items: flex-start;
    gap: 0.4rem;
    font-size: 0.72rem;
    color: #9ca3af;
    padding: 0.2rem 0;
}
.fact-bullet { color: #e08a20; font-weight: 700; flex-shrink: 0; }

/* ── Health status row ────────────────────────────────────── */
.health-row {
    display: flex;
    justify-content: space-between;
    font-size: 0.68rem;
    padding: 0.3rem 0;
    border-bottom: 1px solid #1e2535;
    color: #6b7280;
}
.health-row:last-child { border-bottom: none; }
.health-ok  { color: #22c55e; font-weight: 600; }
.health-err { color: #ef4444; font-weight: 600; }

/* ── Manual trigger form ──────────────────────────────────── */
.stTextArea textarea, .stTextInput input {
    background: #0d1117 !important;
    border: 1px solid #1e2535 !important;
    color: #e8eaf0 !important;
    border-radius: 4px !important;
    font-family: 'Courier New', monospace !important;
    font-size: 0.8rem !important;
}
.stTextArea textarea:focus, .stTextInput input:focus {
    border-color: #e08a20 !important;
    box-shadow: 0 0 0 1px #e08a2055 !important;
}

/* ── Buttons ──────────────────────────────────────────────── */
.stButton > button {
    background: #e08a20 !important;
    color: #0a0c14 !important;
    border: none !important;
    font-family: 'Courier New', monospace !important;
    font-weight: 700 !important;
    font-size: 0.75rem !important;
    letter-spacing: 0.08em !important;
    text-transform: uppercase !important;
    border-radius: 3px !important;
    padding: 0.4rem 1rem !important;
    width: 100% !important;
    transition: opacity 0.15s !important;
}
.stButton > button:hover { opacity: 0.85 !important; }
.stButton > button:disabled { opacity: 0.4 !important; }

/* ── Selectbox / filters ──────────────────────────────────── */
[data-testid="stSelectbox"] > div > div {
    background: #111624 !important;
    border: 1px solid #1e2535 !important;
    color: #e8eaf0 !important;
    border-radius: 4px !important;
    font-size: 0.75rem !important;
}

/* ── Scrollbar ────────────────────────────────────────────── */
::-webkit-scrollbar       { width: 4px; height: 4px; }
::-webkit-scrollbar-track { background: #0a0c14; }
::-webkit-scrollbar-thumb { background: #1e2535; border-radius: 2px; }
::-webkit-scrollbar-thumb:hover { background: #374151; }

/* ── Spinner override ─────────────────────────────────────── */
.stSpinner > div { border-top-color: #e08a20 !important; }

/* ── Divider ──────────────────────────────────────────────── */
hr { border-color: #1e2535 !important; margin: 0.75rem 0 !important; }

/* ── Columns gap fix ──────────────────────────────────────── */
[data-testid="column"] { padding: 0 0.3rem !important; }

/* ── Success / Error / Warning messages ───────────────────── */
[data-testid="stAlert"] {
    background: #111624 !important;
    border-radius: 4px !important;
    font-size: 0.75rem !important;
    font-family: 'Courier New', monospace !important;
}
</style>
"""
