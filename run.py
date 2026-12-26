"""Desk Studio v2 launcher — binds LAN Wi-Fi, prints URLs & terminal QR code."""

from __future__ import annotations

import sys

sys.coinit_flags = 0  # Force COM MTA before any comtypes/pycaw imports

import argparse  # noqa: E402
import json  # noqa: E402
import webbrowser  # noqa: E402

import uvicorn  # noqa: E402

from server.adapters.antigravity_monitor import install_hook  # noqa: E402
from server.adapters.system_telemetry import get_primary_lan_ip  # noqa: E402
from server.app import create_app  # noqa: E402
from server.config import DEFAULT_HOST, DEFAULT_PORT  # noqa: E402


def _print_qr(url: str) -> None:
    try:
        import qrcode

        qr = qrcode.QRCode(border=1)
        qr.add_data(url)
        qr.make(fit=True)
        qr.print_ascii(invert=True)
    except Exception as exc:
        print(f"  (QR unavailable: {exc})")


def main() -> None:
    parser = argparse.ArgumentParser(description="Desk Studio v2 — Wi-Fi Mini Desk Monitor & Stream Deck")
    parser.add_argument("--host", default=DEFAULT_HOST)
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--install-hook", action="store_true", help="Merge Antigravity hooks.json and exit")
    parser.add_argument("--no-browser", action="store_true", help="Do not auto-open /studio")
    args = parser.parse_args()

    if args.install_hook:
        print(json.dumps(install_hook(), ensure_ascii=False, indent=2))
        sys.exit(0)

    lan_ip, adapter, tun = get_primary_lan_ip()
    j5_url = f"http://{lan_ip}:{args.port}/"
    studio_url = f"http://127.0.0.1:{args.port}/studio"

    print("=" * 62)
    print("  Desk Studio v2  |  Samsung Galaxy J5 + Windows 11")
    print(f"  J5 Display (Wi-Fi) : {j5_url}")
    print(f"  Studio Customizer  : {studio_url}")
    print(f"  Adapter            : {adapter} | VPN TUN: {tun}")
    print("=" * 62)
    _print_qr(j5_url)
    print("  Scan the QR code on Galaxy J5 (Chrome) over the same Wi-Fi.")
    print("=" * 62)

    if not args.no_browser:
        try:
            webbrowser.open(studio_url)
        except Exception:
            pass

    app = create_app(start_daemons=True)
    uvicorn.run(app, host=args.host, port=args.port, log_level="warning")


if __name__ == "__main__":
    main()
