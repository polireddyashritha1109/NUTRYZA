import json
import os
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import Request, urlopen


def main():
    url = os.environ.get("SUPABASE_URL", "").rstrip("/")
    service_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
    email = os.environ.get("SUPABASE_TEST_EMAIL", "")
    password = os.environ.get("SUPABASE_TEST_PASSWORD", "")
    if not all((url, service_key, email, password)):
        raise SystemExit("Local Supabase URL, service key, and dedicated test credentials are required.")
    parsed_url = urlparse(url)
    if parsed_url.scheme != "http" or parsed_url.hostname not in ("localhost", "127.0.0.1", "::1"):
        raise SystemExit("Refusing to create a test user outside a local HTTP Supabase instance.")

    request = Request(
        f"{url}/auth/v1/admin/users",
        data=json.dumps({"email": email, "password": password, "email_confirm": True}).encode("utf-8"),
        headers={
            "apikey": service_key,
            "Authorization": f"Bearer {service_key}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        # The URL is restricted to a loopback HTTP endpoint above.
        with urlopen(request, timeout=15) as response:  # nosec B310
            if response.status not in (200, 201):
                raise SystemExit(f"Local Supabase test-user creation returned HTTP {response.status}.")
    except HTTPError as error:
        raise SystemExit(f"Local Supabase test-user creation returned HTTP {error.code}.") from None
    except URLError as error:
        raise SystemExit(f"Local Supabase test-user creation failed: {error.reason}.") from None
    print("Created isolated QA user in the local Supabase instance.")


if __name__ == "__main__":
    main()
