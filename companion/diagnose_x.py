#!/usr/bin/env python3
"""Read-only, credential-free Pi network diagnostic. Makes no authenticated X requests."""
import argparse
import datetime
import http.client
import json
import platform
import queue
import socket
import ssl
import threading
import time

HOSTS = ("x.com", "api.x.com", "example.com")

def resolve(host, timeout):
    result = queue.Queue(maxsize=1)
    def lookup():
        try:
            result.put((socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM), None))
        except OSError:
            result.put(([], "dns-failed"))
    threading.Thread(target=lookup, daemon=True).start()
    try:
        return result.get(timeout=timeout)
    except queue.Empty:
        return [], "dns-timeout"

def probe_address(host, family, address, timeout):
    started = time.monotonic()
    row = {"family": "IPv6" if family == socket.AF_INET6 else "IPv4", "reachable": False}
    phase = "tcp"
    try:
        with socket.socket(family, socket.SOCK_STREAM) as raw:
            raw.settimeout(timeout)
            raw.connect(address)
            phase = "tls"
            # Keep certificate and hostname verification enabled. No credentials or proxy are used.
            with ssl.create_default_context().wrap_socket(raw, server_hostname=host) as stream:
                row["tlsVerified"] = True
                phase = "http"
                stream.sendall(("GET / HTTP/1.1\r\nHost: " + host + "\r\nUser-Agent: xflushx-connectivity-check/1\r\nConnection: close\r\n\r\n").encode("ascii"))
                response = http.client.HTTPResponse(stream)
                response.begin()
                row.update(reachable=True, httpStatus=response.status, result="http-response")
                response.close()
    except ssl.SSLCertVerificationError:
        row["result"] = "tls-certificate-failed"
    except ssl.SSLError:
        row["result"] = "tls-failed"
    except (TimeoutError, socket.timeout):
        row["result"] = phase + "-timeout"
    except (OSError, http.client.HTTPException):
        row["result"] = phase + "-failed"
    row["elapsedMs"] = round((time.monotonic() - started) * 1000)
    return row

def probe_host(host, timeout):
    addresses, error = resolve(host, timeout)
    if error:
        return {"host": host, "dns": error, "attempts": []}
    chosen = {}
    for family, _, _, _, address in addresses:
        if family in (socket.AF_INET, socket.AF_INET6) and family not in chosen:
            chosen[family] = address
    return {"host": host, "dns": "resolved", "attempts": [probe_address(host, family, address, timeout) for family, address in chosen.items()]}

def interpret(hosts):
    hints = []
    targets = [row for row in hosts if row["host"] != "example.com"]
    if any(row["dns"] != "resolved" for row in targets):
        hints.append("Check the Pi DNS configuration and filtering logs for x.com and api.x.com.")
    attempts = [attempt for row in targets for attempt in row["attempts"]]
    if any(a["result"] == "tls-certificate-failed" for a in attempts):
        hints.append("Check the Pi clock and CA certificates. Certificate verification was kept enabled.")
    if any(a["family"] == "IPv4" and a["reachable"] for a in attempts) and any(a["family"] == "IPv6" and not a["reachable"] for a in attempts):
        hints.append("IPv4 reached X while an IPv6 attempt failed; check the IPv6 route on the Pi/network.")
    if any(a["reachable"] for a in attempts):
        hints.append("An HTTP response confirms network/TLS connectivity only. 401/403/404/429 are not proof of a DNS or TCP failure; account authorization and the intended API route still need separate checks.")
    elif attempts:
        control = next((row for row in hosts if row["host"] == "example.com"), {})
        hints.append("X could not be reached directly. " + ("The control host is reachable; inspect X-specific filtering or routing." if any(a["reachable"] for a in control.get("attempts", [])) else "Check general outbound HTTPS, routing, firewall and any required proxy."))
    return hints

def main():
    import os
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--timeout", type=float, default=5, help="Per DNS/connect/read timeout, 1 to 15 seconds")
    args = parser.parse_args()
    if not 1 <= args.timeout <= 15:
        parser.error("timeout must be between 1 and 15 seconds")
    hosts = [probe_host(host, args.timeout) for host in HOSTS]
    report = {"schema": 1, "checkedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(), "python": platform.python_version(), "tlsLibrary": ssl.OPENSSL_VERSION, "directConnections": True, "proxyConfigured": any(os.environ.get(key) for key in ("HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy")), "hosts": hosts, "findings": interpret(hosts), "scope": "Unauthenticated connection test only. No account data, cookies, headers, IP addresses or proxy values are included."}
    print(json.dumps(report, indent=2))
    return 0 if all(any(a["reachable"] for a in row["attempts"]) for row in hosts if row["host"] != "example.com") else 1

if __name__ == "__main__":
    raise SystemExit(main())
