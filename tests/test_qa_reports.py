import json

import pytest
from defusedxml.common import EntitiesForbidden
from openpyxl import Workbook

from scripts.qa_reports import junit_cases, k6_time_series, security_results, scenario_name, styled_sheet


def test_junit_rejects_xml_entities(tmp_path):
    report = tmp_path / "junit.xml"
    report.write_text(
        """<!DOCTYPE testcase [<!ENTITY external "unexpected">]>
        <testsuite><testcase name="&external;" /></testsuite>""",
        encoding="utf-8",
    )

    with pytest.raises(EntitiesForbidden):
        junit_cases(report)


def test_junit_groups_parameter_data_under_one_distinct_scenario(tmp_path):
    report = tmp_path / "junit.xml"
    report.write_text(
        """<testsuite>
        <testcase classname="test_food" name="test_search[food-1]" time="0.5" />
        <testcase classname="test_food" name="test_search[food-2]" time="0.7" />
        <testcase classname="test_auth" name="test_login" time="0.2"><skipped message="[BLOCKED] missing test account" /></testcase>
        </testsuite>""",
        encoding="utf-8",
    )

    cases = junit_cases(report)

    assert [case["status"] for case in cases] == ["PASS", "PASS", "BLOCKED"]
    assert len({case["scenario"] for case in cases}) == 2
    assert scenario_name("test_search[food-1]") == scenario_name("test_search[food-2]")


def test_k6_timeline_aggregates_real_json_points_into_five_second_buckets(tmp_path):
    raw = tmp_path / "k6.json"
    points = [
        {"metric": "http_req_duration", "data": {"time": "2026-01-01T00:00:00Z", "value": 100}},
        {"metric": "http_req_duration", "data": {"time": "2026-01-01T00:00:04Z", "value": 200}},
        {"metric": "http_reqs", "data": {"time": "2026-01-01T00:00:04Z", "value": 2}},
        {"metric": "vus", "data": {"time": "2026-01-01T00:00:04Z", "value": 100}},
        {"metric": "http_req_failed", "data": {"time": "2026-01-01T00:00:04Z", "value": 0}},
        {"metric": "http_req_duration", "data": {"time": "2026-01-01T00:00:06Z", "value": 400}},
        {"metric": "http_reqs", "data": {"time": "2026-01-01T00:00:06Z", "value": 5}},
        {"metric": "vus", "data": {"time": "2026-01-01T00:00:06Z", "value": 100}},
        {"metric": "http_req_failed", "data": {"time": "2026-01-01T00:00:06Z", "value": 1}},
    ]
    raw.write_text("\n".join(json.dumps(point) for point in points), encoding="utf-8")

    series = k6_time_series(raw)

    assert series["Response time (ms)"] == [150, 400]
    assert series["Requests/s"] == [0.4, 1.0]
    assert series["Virtual users"] == [100, 100]
    assert series["HTTP failures (%)"] == [0, 100]


def test_secret_scanner_values_are_never_copied_into_report_findings(tmp_path):
    report_dir = tmp_path / "security"
    report_dir.mkdir()
    secret_value = "fixture-secret-never-report"
    (report_dir / "gitleaks.json").write_text(json.dumps([{
        "RuleID": "generic-api-key",
        "File": "apps/mobile/example.ts",
        "StartLine": 4,
        "Description": "Generic API key",
        "Secret": secret_value,
    }]), encoding="utf-8")

    findings, controls = security_results(report_dir)

    assert len(findings) == 1
    assert "secret value intentionally omitted" in findings[0]["evidence"]
    assert secret_value not in json.dumps(findings)
    assert ("Gitleaks secret detection", "EXECUTED", "Secrets are excluded from report fields.") in controls


def test_status_cells_get_excel_conditional_formatting():
    sheet = Workbook().active

    styled_sheet(sheet, ["Scenario", "Status"], [["Sign in", "PASS"], ["Save plan", "BLOCKED"]])

    assert sum(len(sheet.conditional_formatting[rule]) for rule in sheet.conditional_formatting) == 5
