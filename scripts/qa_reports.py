import argparse
import json
import os
import re
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

import matplotlib
from defusedxml import ElementTree as ET

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from openpyxl import Workbook, load_workbook
from openpyxl.drawing.image import Image
from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter


ROOT = Path(__file__).resolve().parents[1]
STATUS_COLORS = {
    "PASS": "2E7D32",
    "FAIL": "C62828",
    "BLOCKED": "EF6C00",
    "SKIPPED": "757575",
    "NOT RUN": "616161",
}


def scenario_name(name):
    name = re.sub(r"\[[^\]]*\]", "", name)
    return name.split("::")[-1].strip()


def category(name):
    name = name.casefold()
    for label, terms in (
        ("Authentication", ("auth", "login", "session", "sign")),
        ("Navigation and UI", ("navigation", "layout", "button", "modal", "form", "accessibility")),
        ("Profile and preferences", ("profile", "preference", "diet")),
        ("Food catalogue and nutrition", ("catalogue", "food", "search", "nutrition", "portion", "calorie", "unit")),
        ("Meal planning and safety rules", ("plan", "disease", "allergy", "rule")),
        ("Food log and reports", ("log", "report", "dashboard", "analytics", "persistence")),
        ("Data validation", ("invalid", "boundary", "empty", "duplicate", "missing", "response")),
        ("Device and resilience", ("offline", "network", "crash", "permission", "screen", "resolution", "back")),
    ):
        if any(term in name for term in terms):
            return label
    return "Other"


def junit_cases(path):
    if not path or not path.is_file():
        return []
    root = ET.parse(path).getroot()
    results = []
    for case in root.iter("testcase"):
        name = case.get("name", "unnamed test")
        classname = case.get("classname", "")
        identity = f"{classname}::{scenario_name(name)}".strip(":")
        status = "PASS"
        detail = ""
        failure = case.find("failure")
        error = case.find("error")
        skipped = case.find("skipped")
        if failure is not None or error is not None:
            status = "FAIL"
            node = failure if failure is not None else error
            detail = (node.get("message", "") + "\n" + (node.text or "")).strip()
        elif skipped is not None:
            detail = (skipped.get("message", "") + "\n" + (skipped.text or "")).strip()
            status = "BLOCKED" if "[BLOCKED]" in detail.upper() else "SKIPPED"
        properties = {}
        for prop in case.findall("./properties/property"):
            properties[prop.get("name", "")] = prop.get("value", "")
        results.append({
            "id": properties.get("test_id", f"QA-{len(results) + 1:04d}"),
            "scenario": identity,
            "case": f"{classname}::{name}".strip(":"),
            "category": properties.get("category") or category(identity),
            "status": status,
            "duration": float(case.get("time", "0") or 0),
            "timestamp": properties.get("timestamp", ""),
            "details": detail,
            "screenshot": properties.get("failure_screenshot", ""),
        })
    return results


def styled_sheet(sheet, headers, rows):
    sheet.append(headers)
    for row in rows:
        sheet.append([value if value is not None else "" for value in row])
    sheet.freeze_panes = "A2"
    if sheet.max_column:
        sheet.auto_filter.ref = sheet.dimensions
    for cell in sheet[1]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="175443")
        cell.alignment = Alignment(vertical="center", wrap_text=True)
    for row in sheet.iter_rows(min_row=2):
        for cell in row:
            cell.alignment = Alignment(vertical="top", wrap_text=True)
        status = row[headers.index("Status")].value if "Status" in headers else None
        if status in STATUS_COLORS:
            row[headers.index("Status")].font = Font(bold=True, color=STATUS_COLORS[status])
    if "Status" in headers and sheet.max_row > 1:
        status_column = get_column_letter(headers.index("Status") + 1)
        fill_colors = {
            "PASS": "E8F5E9",
            "FAIL": "FFEBEE",
            "BLOCKED": "FFF3E0",
            "SKIPPED": "ECEFF1",
            "NOT RUN": "ECEFF1",
        }
        for status, color in fill_colors.items():
            sheet.conditional_formatting.add(
                f"{status_column}2:{status_column}{sheet.max_row}",
                FormulaRule(
                    formula=[f'{status_column}2="{status}"'],
                    font=Font(bold=True, color=STATUS_COLORS[status]),
                    fill=PatternFill("solid", fgColor=color),
                ),
            )
    for index, column in enumerate(sheet.columns, 1):
        width = max((len(str(cell.value or "")) for cell in column), default=8)
        sheet.column_dimensions[get_column_letter(index)].width = min(70, max(12, width + 2))
    sheet.row_dimensions[1].height = 30


def save_chart(path, title, labels, values, ylabel="Cases"):
    fig, axis = plt.subplots(figsize=(7.2, 3.8))
    axis.bar(labels or ["No data"], values or [0], color="#24765c")
    axis.set_title(title, fontsize=11, loc="left")
    axis.set_ylabel(ylabel)
    axis.grid(axis="y", alpha=0.25)
    axis.tick_params(axis="x", labelrotation=25)
    fig.tight_layout()
    fig.savefig(path, dpi=140)
    plt.close(fig)


def save_line_chart(path, title, series, ylabel):
    fig, axis = plt.subplots(figsize=(7.2, 3.8))
    for label, values in series.items():
        if values:
            axis.plot(range(len(values)), values, label=label)
    axis.set_title(title, fontsize=11, loc="left")
    axis.set_ylabel(ylabel)
    axis.set_xlabel("Sample")
    axis.grid(alpha=0.25)
    if any(values for values in series.values()):
        axis.legend()
    fig.tight_layout()
    fig.savefig(path, dpi=140)
    plt.close(fig)


def make_test_report(suite, cases, output, metadata):
    output.mkdir(parents=True, exist_ok=True)
    counts = Counter(case["status"] for case in cases)
    scenarios = {case["scenario"] for case in cases}
    executed_scenarios = {
        case["scenario"] for case in cases if case["status"] in ("PASS", "FAIL")
    }
    categories = Counter(case["category"] for case in cases)
    total_duration = sum(case["duration"] for case in cases)
    charts = [
        ("status.png", "Execution status", list(STATUS_COLORS), [counts[key] for key in STATUS_COLORS], "Cases"),
        ("category-coverage.png", "Cases by category", list(categories), list(categories.values()), "Cases"),
        ("duration.png", "Slowest executed cases", [case["id"] for case in sorted(cases, key=lambda row: row["duration"], reverse=True)[:12]],
         [case["duration"] for case in sorted(cases, key=lambda row: row["duration"], reverse=True)[:12]], "Seconds"),
        ("timeline.png", "Execution timeline (duration by case)", [str(i + 1) for i in range(len(cases))],
         [case["duration"] for case in cases], "Seconds"),
    ]
    for name, title, labels, values, ylabel in charts:
        save_chart(output / name, title, labels, values, ylabel)

    book = Workbook()
    summary = book.active
    summary.title = "Executive Summary"
    summary_rows = [
        ("Workflow", suite.title()),
        ("Generated at (UTC)", datetime.now(timezone.utc).isoformat()),
        ("Overall status", "FAIL" if counts["FAIL"] else "BLOCKED" if counts["BLOCKED"] else "PASS" if counts["PASS"] else metadata.get("status", "NOT RUN")),
        ("Distinct scenarios implemented (from collected tests)", len(scenarios)),
        ("Distinct scenarios executed (pass or fail)", len(executed_scenarios)),
        ("Test case executions", len(cases)),
        ("PASS", counts["PASS"]),
        ("FAIL", counts["FAIL"]),
        ("BLOCKED", counts["BLOCKED"]),
        ("SKIPPED", counts["SKIPPED"]),
        ("NOT RUN", counts["NOT RUN"]),
        ("Total execution time (seconds)", round(total_duration, 3)),
        ("Environment", metadata.get("environment", "Not reported")),
        ("Blockers", metadata.get("blockers", "None recorded")),
    ]
    styled_sheet(summary, ["Metric", "Value"], summary_rows)
    summary.column_dimensions["A"].width = 52
    summary.column_dimensions["B"].width = 82
    for chart_index, (name, *_rest) in enumerate(charts):
        image = Image(str(output / name))
        image.width = 520
        image.height = 275
        image.anchor = ("A17", "I17", "A33", "I33")[chart_index]
        summary.add_image(image)

    inventory_rows = [
        (case["id"], case["scenario"], case["case"], case["category"], case["status"],
         round(case["duration"], 3), case["timestamp"])
        for case in cases
    ]
    inventory = book.create_sheet("Test Case Inventory")
    styled_sheet(inventory, ["Test ID", "Distinct Scenario", "Test Case", "Category", "Status", "Duration (s)", "Timestamp (UTC)"], inventory_rows)
    execution = book.create_sheet("Execution Results")
    styled_sheet(execution, ["Test ID", "Test Case", "Category", "Status", "Duration (s)", "Timestamp (UTC)", "Failure or skip details"], [
        (case["id"], case["case"], case["category"], case["status"], round(case["duration"], 3),
         case["timestamp"], case["details"]) for case in cases
    ])
    failed = book.create_sheet("Failed Tests")
    styled_sheet(failed, ["Test ID", "Test Case", "Category", "Status", "Duration (s)", "Failure details", "Screenshot"], [
        (case["id"], case["case"], case["category"], case["status"], round(case["duration"], 3),
         case["details"], case["screenshot"]) for case in cases if case["status"] == "FAIL"
    ])
    blocked = book.create_sheet("Skipped and Blocked Tests")
    styled_sheet(blocked, ["Test ID", "Test Case", "Category", "Status", "Reason"], [
        (case["id"], case["case"], case["category"], case["status"], case["details"])
        for case in cases if case["status"] in ("BLOCKED", "SKIPPED", "NOT RUN")
    ])
    device = book.create_sheet("Device and Emulator Details" if suite == "appium" else "Browser Compatibility")
    styled_sheet(device, ["Property", "Value"], sorted(metadata.items()))
    timeline = book.create_sheet("Execution Timeline")
    styled_sheet(timeline, ["Test ID", "Timestamp (UTC)", "Duration (s)", "Status", "Test Case"], [
        (case["id"], case["timestamp"], round(case["duration"], 3), case["status"], case["case"])
        for case in cases
    ])
    defects = book.create_sheet("Defect Details")
    styled_sheet(defects, ["Finding ID", "Severity", "Affected Component", "Description / Evidence", "Recommended Remediation", "Status"], [
        (case["id"], "Unclassified", case["case"], case["details"], "Review the failing assertion and captured evidence.", "Open")
        for case in cases if case["status"] == "FAIL"
    ])
    path = output / f"{suite}-test-report.xlsx"
    book.save(path)
    check = load_workbook(path, read_only=True)
    if len(check.sheetnames) < 8:
        raise RuntimeError(f"Workbook validation failed: {path}")
    check.close()
    write_summary(suite, cases, output, metadata, counts, len(scenarios), len(executed_scenarios), charts)


def write_summary(suite, cases, output, metadata, counts, distinct, executed, charts):
    statuses = ["PASS", "FAIL", "BLOCKED", "SKIPPED", "NOT RUN"]
    lines = [
        f"# {suite.title()} QA results",
        "",
        f"- **Overall:** {metadata.get('status') or ('FAIL' if counts['FAIL'] else 'BLOCKED' if counts['BLOCKED'] else 'PASS' if counts['PASS'] else 'NOT RUN')}",
        f"- **Distinct scenarios implemented:** {distinct}",
        f"- **Distinct scenarios actually executed:** {executed}",
        f"- **Test case executions:** {len(cases)}",
        "- **Statuses:** " + " · ".join(f"{key}: {counts[key]}" for key in statuses),
        f"- **Environment:** {metadata.get('environment', 'Not reported')}",
        f"- **Blockers:** {metadata.get('blockers', 'None recorded')}",
        "",
        "## Execution status",
        "",
        "```mermaid",
        "xychart-beta",
        '  x-axis ["' + '", "'.join(statuses) + '"]',
        "  y-axis \"Cases\" 0 --> " + str(max(1, max((counts[key] for key in statuses), default=0))),
        "  bar [" + ", ".join(str(counts[key]) for key in statuses) + "]",
        "```",
        "",
        "PNG graphs are attached to this run and embedded in the workbook.",
        "",
    ]
    for chart_index, (name, title, labels, values, _ylabel) in enumerate(charts):
        if chart_index == 0:
            continue
        if not labels or not values:
            lines += [f"## {title}", "", "No execution data was recorded for this graph.", ""]
            continue
        lines += [
            f"## {title}",
            "",
            "```mermaid",
            "xychart-beta",
            '  x-axis ["' + '", "'.join(str(label).replace('"', "'")[:24] for label in labels[:20]) + '"]',
            "  y-axis \"Value\" 0 --> " + str(max(1, int(max(values, default=0) + 1))),
            "  bar [" + ", ".join(str(round(value, 3)) for value in values[:20]) + "]",
            "```",
            "",
        ]
    (output / "summary.md").write_text("\n".join(lines), encoding="utf-8")


def read_json(path):
    if not path.is_file():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        return {"_read_error": str(error)}


def finding(source, identifier, severity, component, description, evidence="", recommendation="Review the finding and follow the upstream remediation guidance."):
    severity_name = str(severity or "Unknown").title()
    if severity_name == "Moderate":
        severity_name = "Medium"
    elif severity_name == "Error":
        severity_name = "High"
    elif severity_name == "Warning":
        severity_name = "Medium"
    elif severity_name in ("Info", "Informational"):
        severity_name = "Low"
    return {
        "id": str(identifier or f"{source.upper().replace(' ', '-')}-UNSPECIFIED"),
        "source": source,
        "severity": severity_name,
        "component": str(component or "Unspecified"),
        "description": str(description or "Scanner reported an issue."),
        "evidence": str(evidence or ""),
        "recommendation": str(recommendation or ""),
        "status": "Open",
    }


def security_results(output):
    findings = []
    controls = []

    def control(name, path, detail=""):
        exists = path.exists()
        controls.append((name, "EXECUTED" if exists else "NOT RUN", detail if exists else "No result file was produced."))
        return read_json(path) if exists else None

    semgrep_path = output / "semgrep.json"
    semgrep = control("Semgrep static analysis", semgrep_path, "Results parsed from semgrep.json")
    if isinstance(semgrep, dict):
        for result in semgrep.get("results", []):
            extra = result.get("extra", {})
            findings.append(finding(
                "Semgrep", result.get("check_id"), extra.get("severity"), result.get("path"),
                extra.get("message"), f"Line {result.get('start', {}).get('line', '?')}",
                "Review the rule guidance and correct or suppress only with documented justification.",
            ))

    bandit_path = output / "bandit.json"
    bandit = control("Bandit Python analysis", bandit_path, "Results parsed from bandit.json")
    if isinstance(bandit, dict):
        for result in bandit.get("results", []):
            findings.append(finding(
                "Bandit", result.get("test_id"), result.get("issue_severity"), result.get("filename"),
                result.get("issue_text"), f"Line {result.get('line_number', '?')}",
                "Review the identified Python code and apply the Bandit remediation guidance.",
            ))

    npm_path = output / "npm-audit.json"
    npm = control("npm audit", npm_path, "Results parsed from npm-audit.json")
    if isinstance(npm, dict):
        for name, item in npm.get("vulnerabilities", {}).items():
            advisories = [entry for entry in item.get("via", []) if isinstance(entry, dict)] or [{}]
            for advisory in advisories:
                findings.append(finding(
                    "npm audit", advisory.get("url") or name, item.get("severity"), name,
                    advisory.get("title") or f"Affected versions: {item.get('range', 'not reported')}",
                    f"Direct dependency: {item.get('isDirect', False)}; fix available: {item.get('fixAvailable', False)}",
                    "Update to a patched compatible release and rerun npm audit.",
                ))

    pip_path = output / "pip-audit.json"
    pip_data = control("pip-audit", pip_path, "Results parsed from pip-audit.json")
    dependencies = pip_data.get("dependencies", []) if isinstance(pip_data, dict) else pip_data if isinstance(pip_data, list) else []
    for dependency in dependencies:
        for vulnerability in dependency.get("vulns", []):
            findings.append(finding(
                "pip-audit", vulnerability.get("id"), "Unknown", dependency.get("name"),
                vulnerability.get("description") or "Known Python dependency vulnerability.",
                f"Installed version: {dependency.get('version')}; fixed versions: {', '.join(vulnerability.get('fix_versions', []))}",
                "Upgrade to one of the listed fixed versions and rerun pip-audit.",
            ))

    osv_path = output / "osv.json"
    osv = control("OSV dependency scan", osv_path, "Results parsed from osv.json")
    for result in (osv or {}).get("results", []) if isinstance(osv, dict) else []:
        for package in result.get("packages", []):
            for vulnerability in package.get("vulnerabilities", []):
                findings.append(finding(
                    "OSV", vulnerability.get("id"), "Unknown", package.get("package", {}).get("name"),
                    vulnerability.get("summary"), vulnerability.get("details", "")[:400],
                    "Upgrade to an unaffected release identified by OSV.",
                ))

    secrets_path = output / "gitleaks.json"
    secrets = control("Gitleaks secret detection", secrets_path, "Secrets are excluded from report fields.")
    if isinstance(secrets, list):
        for leak in secrets:
            findings.append(finding(
                "Gitleaks", leak.get("Fingerprint") or leak.get("RuleID"), "High",
                leak.get("File"), leak.get("Description") or leak.get("RuleID"),
                f"Line {leak.get('StartLine', '?')}; secret value intentionally omitted.",
                "Revoke and rotate the exposed credential, then remove it from tracked history.",
            ))

    zap_path = output / "zap.json"
    zap = control("OWASP ZAP passive baseline", zap_path, "Results parsed from zap.json")
    sites = zap.get("site", []) if isinstance(zap, dict) else []
    for site in sites:
        for alert in site.get("alerts", []):
            risk = alert.get("riskdesc", "Unknown").split(" ", 1)[0]
            for instance in alert.get("instances", [])[:5]:
                findings.append(finding(
                    "OWASP ZAP", alert.get("pluginid"), risk, instance.get("uri"),
                    alert.get("name"), instance.get("evidence", ""),
                    alert.get("solution", "Review the ZAP alert and apply its remediation guidance."),
                ))

    mobile_path = output / "mobile-security.json"
    mobile = control("Mobile security configuration", mobile_path, "Results parsed from mobile-security.json")
    if isinstance(mobile, dict):
        for result in mobile.get("findings", []):
            findings.append(finding(
                "Mobile security", result.get("id"), result.get("severity"), result.get("component"),
                result.get("description"), result.get("evidence"), result.get("recommendation"),
            ))

    rls_path = output / "supabase-rls.txt"
    rls_status = "NOT RUN"
    rls_detail = "Supabase database test output was not produced."
    if rls_path.exists():
        rls_text = rls_path.read_text(encoding="utf-8", errors="replace")
        if "QA_COMMAND_STATUS=PASS" in rls_text:
            rls_status = "PASS"
        elif "QA_COMMAND_STATUS=FAIL" in rls_text:
            rls_status = "FAIL"
        elif re.search(r"not ok \d+", rls_text, re.IGNORECASE) or "failed" in rls_text.casefold():
            rls_status = "FAIL"
        elif re.search(r"ok \d+", rls_text, re.IGNORECASE) and "tests passed" in rls_text.casefold():
            rls_status = "PASS"
        else:
            rls_status = "NOT RUN"
        rls_detail = "Database test output captured; review raw run logs for full TAP evidence."
    controls.append(("Supabase RLS and database tests", rls_status, rls_detail))
    return findings, controls


def make_security_report(output, metadata):
    output.mkdir(parents=True, exist_ok=True)
    findings, controls = security_results(output)
    severities = Counter(item["severity"].casefold() for item in findings)
    categories = Counter(item["source"] for item in findings)
    dependencies = Counter(item["severity"].casefold() for item in findings if item["source"] in ("npm audit", "pip-audit", "OSV"))
    overall = "FAIL" if any(severities[key] for key in ("critical", "high")) or any(state == "FAIL" for _, state, _ in controls) else "REVIEW" if findings else "PASS" if all(state in ("EXECUTED", "PASS") for _, state, _ in controls) else "PARTIAL"
    charts = [
        ("severity.png", "Findings by severity", ["Critical", "High", "Medium", "Low", "Unknown"], [severities[key.casefold()] for key in ("Critical", "High", "Medium", "Low", "Unknown")]),
        ("category.png", "Findings by category", list(categories), list(categories.values())),
        ("dependency-severity.png", "Dependency vulnerability severity", ["Critical", "High", "Medium", "Low", "Unknown"], [dependencies[key.casefold()] for key in ("Critical", "High", "Medium", "Low", "Unknown")]),
        ("remediation.png", "Remediation status", ["Open", "In progress", "Resolved"], [len(findings), 0, 0]),
    ]
    for name, title, labels, values in charts:
        save_chart(output / name, title, labels, values, "Findings")

    book = Workbook()
    summary = book.active
    summary.title = "Security Summary"
    summary_rows = [
        ("Generated at (UTC)", datetime.now(timezone.utc).isoformat()),
        ("Overall status", overall),
        ("Security certification", "Not assessed; this report is not a certification."),
        ("Total findings", len(findings)),
        ("Critical", severities["critical"]),
        ("High", severities["high"]),
        ("Medium", severities["medium"]),
        ("Low", severities["low"]),
        ("Scanners executed", sum(state in ("EXECUTED", "PASS", "FAIL") for _, state, _ in controls)),
        ("Checks not run", sum(state == "NOT RUN" for _, state, _ in controls)),
        ("Environment", metadata.get("environment", "Not reported")),
    ]
    styled_sheet(summary, ["Metric", "Value"], summary_rows)
    summary.column_dimensions["A"].width = 45
    summary.column_dimensions["B"].width = 84
    for name, *_ in charts:
        image = Image(str(output / name))
        image.width = 520
        image.height = 275
        image.anchor = ("A14", "I14", "A30", "I30")[charts.index(next(chart for chart in charts if chart[0] == name))]
        summary.add_image(image)

    all_headers = ["Finding ID", "Severity", "Affected Component", "Description", "Evidence", "Recommended Remediation", "Status", "Source"]
    all_rows = [(item["id"], item["severity"], item["component"], item["description"], item["evidence"],
                 item["recommendation"], item["status"], item["source"]) for item in findings]
    grouped = {
        "Static Analysis": {"Semgrep", "Bandit"},
        "Dependency Vulnerabilities": {"npm audit", "pip-audit", "OSV"},
        "Secret Detection": {"Gitleaks"},
        "OWASP ZAP Findings": {"OWASP ZAP"},
        "Mobile Security": {"Mobile security"},
    }
    for sheet_name, sources in grouped.items():
        sheet = book.create_sheet(sheet_name)
        rows = [row for row, item in zip(all_rows, findings) if item["source"] in sources]
        styled_sheet(sheet, all_headers, rows or [("", "", "", "No finding records available; check scanner execution status in the Security Summary.", "", "", "Check Summary", ", ".join(sorted(sources)))])
    supabase_sheet = book.create_sheet("Supabase Security")
    styled_sheet(supabase_sheet, ["Control", "Status", "Evidence"], controls)
    recommendations = book.create_sheet("Remediation Recommendations")
    styled_sheet(recommendations, ["Finding ID", "Severity", "Affected Component", "Recommended Remediation", "Status"], [
        (item["id"], item["severity"], item["component"], item["recommendation"], item["status"])
        for item in findings
    ] or [("", "", "", "No scanner findings were emitted; check scanner execution status in the Security Summary.", "Not applicable")])
    workbook_path = output / "devsecops-security-report.xlsx"
    book.save(workbook_path)
    verify = load_workbook(workbook_path, read_only=True)
    if len(verify.sheetnames) != 8:
        raise RuntimeError("Security workbook is missing a required worksheet.")
    verify.close()

    lines = [
        "# DevSecOps and security results",
        "",
        f"- **Overall:** {overall}",
        f"- **Findings:** {len(findings)} (critical {severities['critical']}, high {severities['high']}, medium {severities['medium']}, low {severities['low']})",
        f"- **Scanner checks executed:** {sum(state in ('EXECUTED', 'PASS', 'FAIL') for _, state, _ in controls)} / {len(controls)}",
        "- **Certification:** No security certification or perfect score is claimed.",
        "",
        "```mermaid",
        "xychart-beta",
        '  x-axis ["Critical", "High", "Medium", "Low", "Unknown"]',
        "  y-axis \"Findings\" 0 --> " + str(max(1, max(severities.values(), default=0))),
        "  bar [" + ", ".join(str(severities[key]) for key in ("critical", "high", "medium", "low", "unknown")) + "]",
        "```",
        "",
        "PNG graphs are attached to this run and embedded in the workbook.",
        "",
        "## Checks",
        "",
    ]
    lines.extend(f"- **{name}: {state}** — {detail}" for name, state, detail in controls)
    (output / "summary.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    return overall


def k6_summary_data(path):
    if not path or not path.is_file():
        return {}
    data = read_json(path) or {}
    metrics = data.get("metrics", {}) if isinstance(data, dict) else {}
    for metric in metrics.values():
        if "values" not in metric:
            values = dict(metric)
            if "value" in values:
                values["rate"] = values["value"]
            metric["values"] = values
    return metrics


def k6_time_series(path):
    series = {"Response time (ms)": [], "Requests/s": [], "Virtual users": [], "HTTP failures (%)": []}
    if not path or not path.is_file():
        return series
    buckets = {}
    with path.open(encoding="utf-8") as file:
        for line in file:
            try:
                point = json.loads(line)
            except json.JSONDecodeError:
                continue
            metric = point.get("metric")
            value = point.get("data", {}).get("value")
            timestamp = point.get("data", {}).get("time")
            try:
                bucket = int(datetime.fromisoformat(timestamp.replace("Z", "+00:00")).timestamp() // 5)
            except (AttributeError, ValueError):
                bucket = len(buckets)
            slot = buckets.setdefault(bucket, {"durations": [], "requests": 0.0, "vus": None, "failures": []})
            if metric == "http_req_duration" and value is not None:
                slot["durations"].append(float(value))
            elif metric == "http_reqs" and value is not None:
                slot["requests"] += float(value)
            elif metric == "vus" and value is not None:
                slot["vus"] = float(value)
            elif metric == "http_req_failed" and value is not None:
                slot["failures"].append(float(value))
    for bucket in sorted(buckets):
        slot = buckets[bucket]
        if slot["durations"]:
            series["Response time (ms)"].append(sum(slot["durations"]) / len(slot["durations"]))
        series["Requests/s"].append(slot["requests"] / 5)
        if slot["vus"] is not None:
            series["Virtual users"].append(slot["vus"])
        if slot["failures"]:
            series["HTTP failures (%)"].append(sum(slot["failures"]) * 100 / len(slot["failures"]))
    return series


def metric_value(metrics, name, key, default=None):
    return metrics.get(name, {}).get("values", {}).get(key, default)


def make_performance_report(summary_path, raw_path, output, metadata):
    output.mkdir(parents=True, exist_ok=True)
    metrics = k6_summary_data(summary_path)
    summary_data = read_json(summary_path) if summary_path and summary_path.is_file() else {}
    time_series = k6_time_series(raw_path)
    duration = metrics.get("http_req_duration", {}).get("values", {})
    request_metrics = metrics.get("http_reqs", {}).get("values", {})
    failed_rate = metric_value(metrics, "http_req_failed", "rate")
    total_requests = metric_value(metrics, "http_reqs", "count", 0)
    p95_target = float(metadata.get("p95_target_ms", os.environ.get("K6_P95_TARGET_MS", "500")))
    failure_target = float(metadata.get("failure_rate_target", os.environ.get("K6_FAILURE_RATE_TARGET", "0.01")))
    executed = total_requests > 0 and failed_rate is not None and duration.get("p(95)") is not None
    profile = metadata.get("profile", os.environ.get("K6_PROFILE", "not selected"))
    profile_targets = {"smoke": 1, "load": 100, "stress": 200, "spike": 100, "endurance": 100}
    target_vus = metadata.get("target_vus", os.environ.get("K6_TARGET_VUS", profile_targets.get(profile, "Not reported")))
    measured_peak_vus = max(time_series["Virtual users"], default=0)
    minimum_expected_vus = 1 if profile == "smoke" else 100 if profile in profile_targets else None
    run_duration_ms = (summary_data or {}).get("state", {}).get("testRunDurationMs")
    if run_duration_ms is None and request_metrics.get("rate"):
        run_duration_ms = 1000 * total_requests / request_metrics["rate"]
    threshold_failed = (
        failed_rate is not None and failed_rate >= failure_target
        or duration.get("p(95)") is not None and duration["p(95)"] >= p95_target
        or minimum_expected_vus is not None and measured_peak_vus < minimum_expected_vus
    )
    overall = "NOT RUN" if not executed else "FAIL" if threshold_failed else "PASS"
    charts = [
        ("response-time.png", "Response time over time", {"Response time": time_series["Response time (ms)"]}, "Milliseconds"),
        ("requests-per-second.png", "Requests per second", {"Requests/s": time_series["Requests/s"]}, "Requests/s"),
        ("virtual-users.png", "Virtual users over time", {"Virtual users": time_series["Virtual users"]}, "VUs"),
        ("http-failure-rate.png", "HTTP failure rate over time", {"HTTP failure (%)": time_series["HTTP failures (%)"]}, "Percent"),
    ]
    percentiles = [(key, duration.get(key)) for key in ("med", "p(90)", "p(95)", "p(99)")]
    save_line_chart(output / charts[0][0], charts[0][1], charts[0][2], charts[0][3])
    save_line_chart(output / charts[1][0], charts[1][1], charts[1][2], charts[1][3])
    save_line_chart(output / charts[2][0], charts[2][1], charts[2][2], charts[2][3])
    save_line_chart(output / charts[3][0], charts[3][1], charts[3][2], charts[3][3])
    save_chart(output / "percentiles.png", "Response-time percentiles", [key for key, _ in percentiles],
               [value or 0 for _, value in percentiles], "Milliseconds")

    book = Workbook()
    summary_sheet = book.active
    summary_sheet.title = "Performance Summary"
    summary_rows = [
        ("Generated at (UTC)", datetime.now(timezone.utc).isoformat()),
        ("Overall status", metadata.get("status", overall)),
        ("Profile", profile),
        ("Virtual-user target", target_vus),
        ("Measured peak VUs", measured_peak_vus or "Not run"),
        ("Run duration (seconds)", round(run_duration_ms / 1000, 3) if run_duration_ms else "Not reported"),
        ("Total requests", total_requests or "Not run"),
        ("Requests per second", request_metrics.get("rate", "Not run")),
        ("Average response time (ms)", duration.get("avg", "Not run")),
        ("Median response time (ms)", duration.get("med", "Not run")),
        ("P90 response time (ms)", duration.get("p(90)", "Not run")),
        ("P95 response time (ms)", duration.get("p(95)", "Not run")),
        ("P99 response time (ms)", duration.get("p(99)", "Not run")),
        ("HTTP failure rate", failed_rate if failed_rate is not None else "Not run"),
        ("Data received (bytes)", metric_value(metrics, "data_received", "count", "Not run")),
        ("Data sent (bytes)", metric_value(metrics, "data_sent", "count", "Not run")),
        ("Environment", metadata.get("environment", "Not reported")),
        ("Blockers", metadata.get("blockers", "None recorded")),
    ]
    styled_sheet(summary_sheet, ["Metric", "Value"], summary_rows)
    summary_sheet.column_dimensions["A"].width = 42
    summary_sheet.column_dimensions["B"].width = 76
    for index, (name, *_rest) in enumerate(charts + [("percentiles.png", "Response-time percentiles", {}, "Milliseconds")]):
        image = Image(str(output / name))
        image.width = 520
        image.height = 275
        image.anchor = ("A19", "I19", "A35", "I35", "A51")[index]
        summary_sheet.add_image(image)

    endpoint_rows = [
        ("Supabase Auth", "POST /auth/v1/token?grant_type=password", "Create one dedicated test-account session during setup."),
        ("PostgREST", "GET /rest/v1/nutryza_profiles", "Read the RLS-scoped signed-in user's profile."),
        ("PostgREST", "GET /rest/v1/nutryza_food_entries", "Read the RLS-scoped signed-in user's food entries."),
        ("PostgREST", "GET /rest/v1/nutryza_user_preferences", "Read favourites and saved plans."),
    ]
    styled_sheet(book.create_sheet("Endpoint Inventory"), ["Service", "Endpoint", "Purpose"], endpoint_rows)
    styled_sheet(book.create_sheet("Request Metrics"), ["Metric", "Value", "Unit"], [
        ("Total requests", total_requests or "Not run", "requests"),
        ("Request rate", request_metrics.get("rate", "Not run"), "requests/s"),
        ("HTTP failure rate", failed_rate if failed_rate is not None else "Not run", "ratio"),
        ("Timeout rate", metric_value(metrics, "request_timeouts", "rate", "Not run"), "ratio"),
        ("Timeout count", metric_value(metrics, "request_timeouts", "fails", "Not run"), "requests"),
        ("Data received", metric_value(metrics, "data_received", "count", "Not run"), "bytes"),
        ("Data sent", metric_value(metrics, "data_sent", "count", "Not run"), "bytes"),
    ])
    styled_sheet(book.create_sheet("Virtual User Profiles"), ["Profile", "Target VUs", "Run duration", "Status"], [
        (profile, target_vus,
         metadata.get("duration", os.environ.get("K6_DURATION", "Not reported")), metadata.get("status", overall))
    ])
    styled_sheet(book.create_sheet("Response Time Percentiles"), ["Statistic", "Milliseconds"], [
        (("Average" if key == "avg" else "Median" if key == "med" else key.upper()), duration.get(key, "Not run"))
        for key in ("avg", "med", "p(90)", "p(95)", "p(99)")
    ])
    styled_sheet(book.create_sheet("Error Analysis"), ["Metric", "Value", "Target", "Assessment"], [
        ("HTTP failure rate", failed_rate if failed_rate is not None else "Not run", failure_target,
         "FAIL" if failed_rate is not None and failed_rate >= failure_target else "PASS" if failed_rate is not None else "NOT RUN"),
        ("Timeout rate", metric_value(metrics, "request_timeouts", "rate", "Not run"), 0.01,
         "FAIL" if metric_value(metrics, "request_timeouts", "rate") is not None and metric_value(metrics, "request_timeouts", "rate") >= 0.01 else "PASS" if executed else "NOT RUN"),
        ("P95 response time (ms)", duration.get("p(95)", "Not run"), p95_target,
         "FAIL" if duration.get("p(95)") is not None and duration["p(95)"] >= p95_target else "PASS" if duration.get("p(95)") is not None else "NOT RUN"),
    ])
    time_rows = []
    for metric, values in time_series.items():
        time_rows.extend((metric, index + 1, value) for index, value in enumerate(values))
    styled_sheet(book.create_sheet("Load Test Timeline"), ["Metric", "Sample", "Value"], time_rows)
    bottleneck = book.create_sheet("Bottleneck Analysis")
    styled_sheet(bottleneck, ["Observation", "Evidence", "Status"], [
        ("P95 response time target", duration.get("p(95)", "Not run"), "FAIL" if duration.get("p(95)") is not None and duration["p(95)"] >= p95_target else "PASS" if executed else "NOT RUN"),
        ("HTTP failure-rate target", failed_rate if failed_rate is not None else "Not run", "FAIL" if failed_rate is not None and failed_rate >= failure_target else "PASS" if executed else "NOT RUN"),
        ("VUs actually observed", measured_peak_vus or "Not run", "Measured from k6 output" if executed else "NOT RUN"),
    ])
    workbook_path = output / "performance-load-test-report.xlsx"
    book.save(workbook_path)
    verify = load_workbook(workbook_path, read_only=True)
    if len(verify.sheetnames) != 8:
        raise RuntimeError("Performance workbook is missing a required worksheet.")
    verify.close()

    lines = [
        "# Performance and load test results",
        "",
        f"- **Overall:** {metadata.get('status', overall)}",
        f"- **Profile:** {profile}",
        f"- **Target VUs:** {target_vus}",
        f"- **Measured peak VUs:** {measured_peak_vus or 'Not run'}",
        f"- **Run duration (seconds):** {round(run_duration_ms / 1000, 3) if run_duration_ms else 'Not reported'}",
        f"- **Total requests:** {total_requests or 'Not run'}",
        f"- **Requests/s:** {request_metrics.get('rate', 'Not run')}",
        f"- **Average / median / P90 / P95 / P99 (ms):** {duration.get('avg', 'Not run')} / {duration.get('med', 'Not run')} / {duration.get('p(90)', 'Not run')} / {duration.get('p(95)', 'Not run')} / {duration.get('p(99)', 'Not run')}",
        f"- **HTTP failure rate:** {failed_rate if failed_rate is not None else 'Not run'}",
        f"- **Timeout rate:** {metric_value(metrics, 'request_timeouts', 'rate', 'Not run')}",
        f"- **Blockers:** {metadata.get('blockers', 'None recorded')}",
        "",
        "PNG graphs are attached to this run and embedded in the workbook. Performance targets are configurable, not guaranteed outcomes.",
        "",
    ]
    for _name, title, chart_series, _ylabel in charts:
        values = next(iter(chart_series.values()))
        if values:
            stride = max(1, len(values) // 20)
            samples = values[::stride][:20]
            lines += [
                f"## {title}",
                "",
                "```mermaid",
                "xychart-beta",
                '  x-axis ["' + '", "'.join(str(index + 1) for index in range(len(samples))) + '"]',
                "  y-axis \"Value\" 0 --> " + str(max(1, int(max(samples) + 1))),
                "  line [" + ", ".join(str(round(value, 3)) for value in samples) + "]",
                "```",
                "",
            ]
        else:
            lines += [f"## {title}", "", "No execution data was recorded for this graph.", ""]
    lines += ["## Response-time percentiles", "", "```mermaid", "xychart-beta",
              '  x-axis ["P50", "P90", "P95", "P99"]',
              "  y-axis \"Milliseconds\" 0 --> " + str(max(1, int(max((value or 0 for _, value in percentiles), default=0) + 1))),
              "  bar [" + ", ".join(str(value or 0) for _, value in percentiles) + "]", "```", ""]
    (output / "summary.md").write_text("\n".join(lines), encoding="utf-8")
    return overall


def main():
    parser = argparse.ArgumentParser(description="Build one workflow's QA workbook, graphs, and summary.")
    parser.add_argument("suite", choices=("selenium", "appium", "devsecops", "performance"))
    parser.add_argument("--junit", type=Path)
    parser.add_argument("--output-dir", type=Path, default=ROOT / "artifacts" / "qa")
    parser.add_argument("--k6-summary", type=Path)
    parser.add_argument("--k6-output", type=Path)
    parser.add_argument("--metadata", type=Path)
    parser.add_argument("--status", choices=("PASS", "FAIL", "BLOCKED", "SKIPPED", "NOT RUN"))
    parser.add_argument("--blocker")
    args = parser.parse_args()

    metadata = json.loads(args.metadata.read_text(encoding="utf-8")) if args.metadata and args.metadata.is_file() else {}
    if args.status:
        metadata["status"] = args.status
    if args.blocker:
        metadata["blockers"] = args.blocker
    metadata.setdefault("environment", os.environ.get("QA_ENVIRONMENT", "GitHub Actions" if os.environ.get("GITHUB_ACTIONS") else "Local"))
    if args.suite in ("selenium", "appium"):
        if args.suite == "selenium":
            metadata.setdefault("browser", os.environ.get("QA_BROWSER", "Chrome / Chromium via Selenium Manager"))
            metadata.setdefault("viewport coverage", "390x844 mobile; 1280x900 desktop")
        else:
            metadata.setdefault("device", os.environ.get("QA_DEVICE", "Android emulator"))
            metadata.setdefault("Android API", os.environ.get("ANDROID_API_LEVEL", "35"))
            metadata.setdefault("Appium server", os.environ.get("APPIUM_URL", "Not reported"))
        cases = junit_cases(args.junit)
        if not cases and not metadata.get("status"):
            metadata["status"] = "NOT RUN"
        make_test_report(args.suite, cases, args.output_dir, metadata)
    elif args.suite == "devsecops":
        make_security_report(args.output_dir, metadata)
    else:
        make_performance_report(args.k6_summary, args.k6_output, args.output_dir, metadata)


if __name__ == "__main__":
    main()
