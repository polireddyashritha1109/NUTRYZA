import json
from pathlib import Path
from xml.etree import ElementTree as ET
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter

root = Path(__file__).resolve().parents[1]
reports = root / "reports"

def write(name, headers, rows):
    book = Workbook()
    sheet = book.active
    sheet.title = "Results"
    sheet.append(headers)
    for row in rows:
        sheet.append(row)
    for cell in sheet[1]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="175443")
    sheet.freeze_panes = "B2"
    sheet.auto_filter.ref = sheet.dimensions
    for i, column in enumerate(sheet.columns, 1):
        sheet.column_dimensions[get_column_letter(i)].width = min(110, max(len(str(c.value)) for c in column) + 3)
    path = reports / (name + ".xlsx")
    book.save(path)
    check = load_workbook(path, read_only=True)
    assert check.active.max_row == sheet.max_row
    check.close()

def results(path):
    return [(t.get("name"), "FAIL" if t.find("failure") is not None or t.find("error") is not None else "SKIPPED" if t.find("skipped") is not None else "PASS", float(t.get("time", 0))) for t in ET.parse(path).iter("testcase")]

unit = results(reports / "unit.xml")
write("nutrition-validation-report", ["Executed check","Status","Seconds"], unit)
for suite in ["selenium","appium"]:
    path = reports / (suite + ".xml")
    write(suite + "-test-report", ["Scenario","Status","Seconds"], results(path) if path.exists() else [("Catalogue suite","NOT RUN",None)])
inventory = json.loads((root / "data/inventory.json").read_text())
write("dataset-inventory", ["USDA dataset","Version","Records","Distinct names","Download","SHA-256"], [(r["source"],r["version"],r["records"],r["uniqueNames"],r["url"],r["sha256"]) for r in inventory])
audit = json.loads((reports / "npm-audit.json").read_text())
write("security-findings", ["Package","Severity","Affected versions","Status"], [(k,v["severity"],v["range"],"Open") for k,v in audit["vulnerabilities"].items()] or [("No advisories","","","PASS")])
write("performance-summary", ["Workload","Status"], [(k,"NOT RUN") for k in ["Smoke","Baseline","Stress","Spike","Sustained"]])
write("endpoint-inventory", ["Service","Resource","Purpose"], [("Supabase Auth","/auth/v1/token","Account session"),("PostgREST","/rest/v1/nutryza_profiles","Profile sync"),("PostgREST","/rest/v1/nutryza_food_entries","Log sync")])
write("master-qa-summary", ["Area","Status","Evidence"], [("Unit and integration","PASS" if unit and all(row[1]=="PASS" for row in unit) else "FAIL",f"{len(unit)} cases in unit.xml"),("Dependency audit","FAIL" if audit["vulnerabilities"] else "PASS","npm-audit.json"),("Clinical review","NOT RUN","No qualified review recorded")])
