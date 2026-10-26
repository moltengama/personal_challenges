import os
import ldap

LDAP_HOST = os.getenv("LDAP_HOST", "localhost")
LDAP_PORT = int(os.getenv("LDAP_PORT", 389))
LDAP_BASE_DN = os.getenv("LDAP_BASE_DN", "dc=overcorp,dc=sec")

LDAP_BIND_USER = f"cn=readonly,{LDAP_BASE_DN}"
LDAP_BIND_PASS = os.getenv("LDAP_READONLY_PASS", "r34d0nly_p4ss")


def authenticate_user(username: str, password: str) -> dict | None:
    """Flujo seguro: búsqueda por uid + bind real con el DN encontrado."""
    try:
        conn = ldap.initialize(f"ldap://{LDAP_HOST}:{LDAP_PORT}")
        conn.set_option(ldap.OPT_NETWORK_TIMEOUT, 5)
        conn.simple_bind_s(LDAP_BIND_USER, LDAP_BIND_PASS)

        result = conn.search_s(
            f"ou=users,{LDAP_BASE_DN}",
            ldap.SCOPE_SUBTREE,
            f"(uid={username})",
            ["uid", "cn", "mail", "givenName"]
        )

        conn.unbind_s()

        if not result:
            return None

        dn, attrs = result[0]

        user_conn = ldap.initialize(f"ldap://{LDAP_HOST}:{LDAP_PORT}")
        user_conn.set_option(ldap.OPT_NETWORK_TIMEOUT, 5)
        user_conn.simple_bind_s(dn, password)
        user_conn.unbind_s()

        return {
            "uid": attrs.get("uid", [b""])[0].decode(),
            "cn": attrs.get("cn", [b"unknown"])[0].decode(),
            "mail": attrs.get("mail", [b""])[0].decode(),
            "givenName": attrs.get("givenName", [b""])[0].decode(),
        }

    except Exception:
        return None


def authenticate_user_vuln(username: str, password: str) -> bool:
    """
    Flujo intencionalmente vulnerable para el challenge:
    - Construye el filtro LDAP concatenando entrada del usuario sin escape.
    - Evalúa directamente el atributo userPassword.
    - Devuelve solo True/False para que /login-api sea un blind oracle.
    """
    try:
        conn = ldap.initialize(f"ldap://{LDAP_HOST}:{LDAP_PORT}")
        conn.set_option(ldap.OPT_NETWORK_TIMEOUT, 5)
        conn.simple_bind_s(LDAP_BIND_USER, LDAP_BIND_PASS)

        search_filter = f"(&(uid={username})(userPassword={password}))"
# f"(&(uid={username})(userPassword={password}))
#f"(&(uid={username})(userPassword=A*))
        result = conn.search_s(
            f"ou=users,{LDAP_BASE_DN}",
            ldap.SCOPE_SUBTREE,
            search_filter,
            ["uid"]
        )

        conn.unbind_s()
        return bool(result)

    except Exception:
        return False