import json
import re
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "apps" / "mobile"
DANGEROUS_PERMISSIONS = {
    "android.permission.READ_CONTACTS",
    "android.permission.WRITE_CONTACTS",
    "android.permission.ACCESS_FINE_LOCATION",
    "android.permission.ACCESS_COARSE_LOCATION",
    "android.permission.RECORD_AUDIO",
    "android.permission.CAMERA",
    "android.permission.READ_SMS",
    "android.permission.SEND_SMS",
    "android.permission.READ_CALL_LOG",
}


def main():
    findings = []
    controls = []
    app_config = json.loads((APP / "app.json").read_text(encoding="utf-8"))
    permissions = app_config.get("expo", {}).get("android", {}).get("permissions", [])
    controls.append({"name": "Android permission declarations", "status": "EXECUTED"})
    for permission in permissions:
        if permission in DANGEROUS_PERMISSIONS:
            findings.append({
                "id": "MOB-PERM-001",
                "severity": "Medium",
                "component": "apps/mobile/app.json",
                "description": "Android declares a sensitive permission that requires product justification.",
                "evidence": permission,
                "recommendation": "Remove unused permissions and document the user-facing purpose of each retained permission.",
            })

    personal_storage = re.compile(r"(?:AsyncStorage|localStorage|indexedDB)\s*\.\s*(?:setItem|put|write)", re.IGNORECASE)
    auth_file = APP / "src" / "auth.ts"
    auth_source = auth_file.read_text(encoding="utf-8") if auth_file.exists() else ""
    for source in APP.rglob("*"):
        if source.suffix not in (".ts", ".tsx", ".js", ".jsx") or source == auth_file:
            continue
        if "node_modules" in source.parts or "android" in source.parts or "ios" in source.parts:
            continue
        text = source.read_text(encoding="utf-8", errors="ignore")
        if personal_storage.search(text):
            findings.append({
                "id": "MOB-STORAGE-001",
                "severity": "High",
                "component": str(source.relative_to(ROOT)),
                "description": "App code appears to persist personal data outside the Supabase auth session adapter.",
                "evidence": "A local browser/native storage write API was found; value content is omitted.",
                "recommendation": "Keep nutrition data in Supabase and use device storage only for authentication tokens.",
            })
    controls.append({
        "name": "Personal data storage review",
        "status": "EXECUTED",
        "detail": "The Supabase auth adapter may persist auth tokens; nutrition-data writes outside that adapter are checked separately.",
    })

    for source in [APP / "app.json", auth_file, APP / "App.tsx"]:
        if not source.exists():
            continue
        text = source.read_text(encoding="utf-8", errors="ignore")
        if "sb_secret_" in text or re.search(r"service[_-]?role[_-]?key", text, re.IGNORECASE):
            findings.append({
                "id": "MOB-SECRET-001",
                "severity": "Critical",
                "component": str(source.relative_to(ROOT)),
                "description": "A service-role or Supabase secret-key marker is present in mobile source.",
                "evidence": "Credential contents are intentionally omitted.",
                "recommendation": "Remove the secret from source, rotate it immediately, and use only a publishable key in the app.",
            })
    controls.append({"name": "Mobile hardcoded secret-marker review", "status": "EXECUTED"})

    android_manifest = APP / "android" / "app" / "src" / "main" / "AndroidManifest.xml"
    if android_manifest.exists():
        manifest = android_manifest.read_text(encoding="utf-8", errors="ignore")
        manifest_permissions = set(re.findall(
            r'<uses-permission[^>]+android:name\s*=\s*"([^"]+)"',
            manifest,
            re.IGNORECASE,
        ))
        for permission in sorted(manifest_permissions.intersection(DANGEROUS_PERMISSIONS)):
            if permission not in permissions:
                findings.append({
                    "id": "MOB-PERM-002",
                    "severity": "Medium",
                    "component": str(android_manifest.relative_to(ROOT)),
                    "description": "Generated Android manifest includes a sensitive permission not listed in app.json.",
                    "evidence": permission,
                    "recommendation": "Review the Expo plugin that adds this permission and remove it if the app does not need it.",
                })
        if re.search(r'usesCleartextTraffic\s*=\s*"true"', manifest, re.IGNORECASE):
            findings.append({
                "id": "MOB-NET-001",
                "severity": "High",
                "component": str(android_manifest.relative_to(ROOT)),
                "description": "Android manifest explicitly permits cleartext network traffic.",
                "evidence": "usesCleartextTraffic=true",
                "recommendation": "Disable cleartext traffic in release builds and use HTTPS endpoints.",
            })
        controls.append({"name": "Android network security configuration", "status": "EXECUTED"})
    else:
        controls.append({"name": "Android network security configuration", "status": "NOT RUN", "detail": "Generated Android manifest is not present."})

    destination = ROOT / "artifacts" / "qa" / "devsecops" / "mobile-security.json"
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(json.dumps({"findings": findings, "controls": controls}, indent=2), encoding="utf-8")
    print(f"Mobile security review completed with {len(findings)} finding(s).")


if __name__ == "__main__":
    main()
