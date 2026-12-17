import os

os.environ["DATABASE_URL"] = "sqlite+pysqlite:///:memory:"
os.environ["APP_ENV"] = "test"
os.environ["ALLOWED_HOSTS"] = "testserver,localhost,backend"
os.environ["APP_SECRET_KEY"] = "test-secret-key-with-more-than-32-characters"

import pytest
from fastapi.testclient import TestClient

from core.security import hash_password
from db.base import Base
from db.session import SessionLocal, engine
from main import app
from models.user import User, UserRole
from services.auth import reset_login_limits


@pytest.fixture(autouse=True)
def reset_database():
    reset_login_limits()
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        db.add_all(
            [
                User(
                    username="admin",
                    full_name="Admin Test",
                    password_hash=hash_password("admin-password"),
                    role=UserRole.ADMIN.value,
                ),
                User(
                    username="viewer",
                    full_name="Viewer Test",
                    password_hash=hash_password("viewer-password"),
                    role=UserRole.VIEWER.value,
                ),
            ]
        )
        db.commit()
    yield
    reset_login_limits()
    Base.metadata.drop_all(bind=engine)


@pytest.fixture
def client():
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def admin_client(client):
    response = client.post(
        "/api/v1/auth/login",
        json={"username": "admin", "password": "admin-password"},
    )
    assert response.status_code == 200
    return client


@pytest.fixture
def viewer_client(client):
    response = client.post(
        "/api/v1/auth/login",
        json={"username": "viewer", "password": "viewer-password"},
    )
    assert response.status_code == 200
    return client


def seed_test_host(admin_client, *, hypervisor_host: str = "proxmox") -> dict[str, int]:
    """Buat Lokasi, Router ISP, dan Server Fisik Hypervisor untuk pengujian."""
    site = admin_client.post(
        "/api/v1/locations", json={"name": "Kampus Test", "kind": "site"}
    ).json()
    building = admin_client.post(
        "/api/v1/locations",
        json={"name": "Gedung Test", "kind": "building", "parent_id": site["id"]},
    ).json()
    floor = admin_client.post(
        "/api/v1/locations",
        json={"name": "Lantai 1", "kind": "floor", "parent_id": building["id"]},
    ).json()
    room = admin_client.post(
        "/api/v1/locations",
        json={"name": "Ruang Server", "kind": "room", "parent_id": floor["id"]},
    ).json()
    router = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "Router Test ISP",
            "kind": "router",
            "address": "10.250.0.1",
            "prometheus_job": "icmp",
            "prometheus_target": "10.250.0.1",
            "room_id": room["id"],
            "port_count": 8,
            "uplink_type": "isp",
        },
    ).json()
    host = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "Server Fisik Test",
            "kind": "hypervisor",
            "hypervisor_host": hypervisor_host,
            "address": "10.250.0.2",
            "prometheus_job": "node",
            "prometheus_target": "10.250.0.2:9100",
            "room_id": room["id"],
            "uplink_type": "device",
            "uplink_device_id": router["id"],
            "uplink_port_number": 1,
        },
    ).json()
    return {"room_id": room["id"], "router_id": router["id"], "host_id": host["id"]}
