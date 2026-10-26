from dataclasses import dataclass, field
from typing import Optional
import time

# ── Catálogo fijo ────────────────────────────────────────────────────────────
@dataclass(frozen=True)
class CatalogProduct:
    code: str
    name: str
    description: str
    price: float


CATALOG_PRODUCTS: list[CatalogProduct] = [
    CatalogProduct(
        code="audit_basic",
        name="Basic Security Audit",
        description="Análisis inicial de superficie de ataque y revisión básica de configuración.",
        price=100.00,
    ),
    CatalogProduct(
        code="audit_web",
        name="Web Application Assessment",
        description="Evaluación de seguridad para aplicaciones web y revisión funcional.",
        price=250.00,
    ),
    CatalogProduct(
        code="phishing_sim",
        name="Phishing Simulation",
        description="Campaña controlada de simulación de phishing para concienciación interna.",
        price=80.00,
    ),
    CatalogProduct(
        code="infra_review",
        name="Infrastructure Review",
        description="Revisión de postura de seguridad en infraestructura y servicios internos.",
        price=300.00,
    ),
]


def list_catalog_products() -> list[CatalogProduct]:
    return CATALOG_PRODUCTS[:]


def get_catalog_product(code: str) -> Optional[CatalogProduct]:
    for product in CATALOG_PRODUCTS:
        if product.code == code:
            return product
    return None


# ── Órdenes / boletas ────────────────────────────────────────────────────────
@dataclass
class Product:
    id: int
    owner_uid: str
    code: str
    name: str
    description: str          # descripción libre del usuario (SSTI)
    catalog_description: str  # descripción fija del catálogo
    price: float
    created_at: float = field(default_factory=time.time)


_products: dict[int, Product] = {}
_next_id = 1


def get_products_by_user(uid: str) -> list[Product]:
    return sorted(
        [p for p in _products.values() if p.owner_uid == uid],
        key=lambda x: x.created_at,
        reverse=True,
    )


def create_product_order(uid: str, product_code: str, user_description: str, final_price: float) -> Product:
    global _next_id

    catalog_product = get_catalog_product(product_code)
    if not catalog_product:
        raise ValueError("Producto no válido.")

    product = Product(
        id=_next_id,
        owner_uid=uid,
        code=catalog_product.code,
        name=catalog_product.name,
        description=user_description,
        catalog_description=catalog_product.description,
        price=final_price,
    )
    _products[_next_id] = product
    _next_id += 1
    return product


def get_product(product_id: int) -> Optional[Product]:
    return _products.get(product_id)


# ── Perfiles ─────────────────────────────────────────────────────────────────
@dataclass
class UserProfile:
    uid: str
    avatar_url: str = "/static/img/default_avatar.png"


_profiles: dict[str, UserProfile] = {}


def get_or_create_profile(uid: str) -> UserProfile:
    if uid not in _profiles:
        _profiles[uid] = UserProfile(uid=uid)
    return _profiles[uid]


def update_avatar(uid: str, url: str) -> UserProfile:
    profile = get_or_create_profile(uid)
    profile.avatar_url = url
    return profile