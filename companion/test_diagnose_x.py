import socket
import ssl
import unittest
from unittest.mock import patch, MagicMock
from diagnose_x import resolve, probe_address, probe_host, interpret

class TestConnectivity(unittest.TestCase):
    def test_dns_failure(self):
        with patch("diagnose_x.socket.getaddrinfo", side_effect=socket.gaierror()):
            self.assertEqual(resolve("x.com", 1), ([], "dns-failed"))
    def test_family_deduplication(self):
        rows = [(socket.AF_INET, 1, 0, "", ("192.0.2.1",443))]*10 + [(socket.AF_INET6,1,0,"",("2001:db8::1",443,0,0))]
        with patch("diagnose_x.resolve", return_value=(rows,None)), patch("diagnose_x.probe_address", return_value={"reachable":True}) as probe:
            self.assertEqual(len(probe_host("x.com", 1)["attempts"]),2)
            self.assertEqual(probe.call_count,2)
    def test_certificate_failure(self):
        with patch("diagnose_x.socket.socket") as sock, patch("diagnose_x.ssl.create_default_context") as context:
            context.return_value.wrap_socket.side_effect=ssl.SSLCertVerificationError()
            row=probe_address("x.com",socket.AF_INET,("192.0.2.1",443),1)
            self.assertEqual(row["result"],"tls-certificate-failed")
            self.assertFalse(row["reachable"])
            self.assertNotIn("192.0.2.1",str(row))
    def test_http_denial_is_network_success(self):
        with patch("diagnose_x.socket.socket"), patch("diagnose_x.ssl.create_default_context"), patch("diagnose_x.http.client.HTTPResponse") as response:
            response.return_value.status=403
            row=probe_address("x.com",socket.AF_INET,("192.0.2.1",443),1)
            self.assertTrue(row["reachable"])
            self.assertEqual(row["httpStatus"],403)
    def test_ipv6_hint(self):
        rows=[{"host":"api.x.com","dns":"resolved","attempts":[{"family":"IPv4","reachable":True,"result":"http-response"},{"family":"IPv6","reachable":False,"result":"tcp-timeout"}]}]
        self.assertTrue(any("IPv6 route" in hint for hint in interpret(rows)))
        self.assertTrue(any("authorization" in hint for hint in interpret(rows)))

if __name__ == "__main__": unittest.main()
