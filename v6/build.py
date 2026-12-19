#!/usr/bin/env python3
"""Build LOMAMO CareLink DIMS into one self-contained HTML file.

Everything (CSS, JS, logo) is inlined so the application runs from a USB
stick, an offline laptop or a sandboxed preview with no network access.
"""
import base64, pathlib, datetime, re, sys

ROOT = pathlib.Path(__file__).parent
SRC = ROOT / "src"
OUT = ROOT / "LOMAMO-CareLink-DIMS-v6.0.html"
OUT_PUBLIC = ROOT.parent / "public" / "carelink-v6.html"

CSS_ORDER = ["styles.css", "console51.css", "console6.css", "portal6.css", "audit6.css", "carelink63.css", "console_color_schemes.css", "admin_ops6.css", "care_review.css", "entry_theme.css", "console_head7.css", "tab_ink.css"]
JS_ORDER = ["data.js", "data6.js", "inventory_data.js", "ink.js", "ink_pad.js", "care_rules.js", "care_workflow.js", "pdca_review.js", "scripture.js", "devotion_rules.js", "announcements.js", "delegation.js", "offline_signin.js", "core.js", "access_rules.js", "media6.js", "media_portal.js", "donor_gate.js", "reports.js", "clinic_appts.js", "clinic_appts_ui.js", "attendance_report.js", "dq6_rules.js", "care_notes.js", "review_queue.js", "progress_bars.js", "home_visit_materials.js", "signature_gate.js", "assessment_bundle.js", "performance_index.js", "budget_forecast.js", "mail_handler.js", "care.js", "ai_scope.js", "ai.js", "charts.js",
            "forms.js", "pharmacy.js", "leave.js", "omaha.js", "schedule.js", "exportdocs.js", "dashboard.js", "files.js", "live.js", "themes.js",
            "ui.js", "navpane.js", "pager.js", "care6_flows.js",
            "views_entry.js", "views_patients.js", "views_ops.js", "views_admin.js",
            "views_care.js", "calling6.js", "views_settings.js", "care_actions.js", "import.js", "sync6.js", "backup.js",
            "views_extra.js", "office_actions.js", "app.js",
            "pmi.js", "recognition.js", "workplace.js", "equipment_loans_ui.js", "referral_recovery.js", "referral_hosted_ui.js", "insight6.js", "indicators6.js", "hub6.js", "entry6.js",
            "org_teams.js", "household.js", "costing.js", "tb_dispensing.js", "master_registry.js", "master_analysis.js", "waiting_urgent.js", "portal_content.js",
            "bmi_clinical6.js", "discharge_hardcopy6.js", "monday_updates.js", "monday_procurement6.js", "monday_procurement_protocol6.js", "episodes.js", "special_budgets.js", "handover_partners6.js", "care_review_ui.js",
            "admin_workflows6.js", "dev_console6.js", "workflow_engine6.js", "visual_audit.js", "strategic_governance67.js", "role_consoles68.js", "security6.js", "table_hints.js", "autosave.js"]

def read(p):
    return (SRC / p).read_text(encoding="utf-8")

def logo_data_uri():
    p = ROOT / "assets" / "lomamo-logo.png"
    b = p.read_bytes()
    return "data:image/png;base64," + base64.b64encode(b).decode("ascii")

def build():
    css = "\n".join(read(f) for f in CSS_ORDER)
    js = "\n".join(read(f) for f in JS_ORDER)
    logo = logo_data_uri()
    pwa_head = (ROOT / "pwa-head.html").read_text(encoding="utf-8")
    pwa_install = (ROOT / "pwa-install.html").read_text(encoding="utf-8").rstrip()
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M")

    html = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#202020">
<meta name="description" content="CareLink Operating System (CareLink C-DIMS v6.11.75) - LOMAMO Foundation Kenya Data & Information Management System">
{pwa_head}<style>
{css}
</style>
</head>
<body>
<div id="root">
  <noscript><div style="padding:40px;font-family:sans-serif">CareLink C-DIMS requires JavaScript. Enable JavaScript in this browser to continue.</div></noscript>
</div>
<script>
/* ===== Embedded assets ===== */
window.LOGO = "{logo}";
window.BUILD_STAMP = "{stamp}";
</script>
<script>
{js}
</script>
{pwa_install}
<!-- Build {stamp} · CareLink C-DIMS v6.11.75 (formerly LOMAMO C-DIMS) · LOMAMO Foundation Kenya -->
</body>
</html>
"""
    # A conflict marker here is a JavaScript syntax error, not untidiness: the
    # marker lands inside a <script> block, and every statement after it dies
    # with the block. Two bundles were once committed in exactly that state and
    # only the Vercel prebuild hid it, so the download and the deployment
    # disagreed. Refuse to write an artefact that cannot run.
    _markers = [
        ("<<<<<<<", re.compile(r"^<{7}(\s|$)", re.M)),
        (">>>>>>>", re.compile(r"^>{7}(\s|$)", re.M)),
        ("=======", re.compile(r"^={7}$", re.M)),
        ("|||||||", re.compile(r"^\|{7}(\s|$)", re.M)),
    ]
    _found = [name for name, rx in _markers if rx.search(html)]
    if _found:
        raise SystemExit(
            "refusing to write a bundle that will not parse: unresolved conflict "
            f"marker(s) {', '.join(_found)}. Resolve the conflict in v6/src and rebuild."
        )

    OUT.write_text(html, encoding="utf-8")
    OUT_PUBLIC.parent.mkdir(parents=True, exist_ok=True)
    OUT_PUBLIC.write_text(html, encoding="utf-8")
    kb = OUT.stat().st_size / 1024
    print(f"Built {OUT.name} + public/carelink-v6.html — {kb:,.1f} KB")
    return OUT

if __name__ == "__main__":
    out = build()
    print("Open this file in any modern browser. No server, no dependencies.")
