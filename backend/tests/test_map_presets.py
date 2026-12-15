import base64


def _png_data_url(extra_bytes: int = 0) -> str:
    raw = b"\x89PNG\r\n\x1a\n" + (b"\x00" * (16 + extra_bytes))
    return "data:image/png;base64," + base64.b64encode(raw).decode("ascii")


def _svg_data_url(svg_text: str) -> str:
    return "data:image/svg+xml;base64," + base64.b64encode(svg_text.encode("utf-8")).decode("ascii")


def test_viewer_cannot_mutate_map_presets(viewer_client):
    denied = viewer_client.post(
        "/api/v1/locations/map-presets",
        json={"scope": "site", "label": "Genset", "color": "amber", "width": 16, "height": 12},
    )
    assert denied.status_code == 403


def test_map_presets_crud_and_permissions(admin_client):
    clean_svg = (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">'
        '<rect width="24" height="24" fill="#3b82f6"/></svg>'
    )

    # Admin creates preset with SVG
    created = admin_client.post(
        "/api/v1/locations/map-presets",
        json={
            "scope": "site",
            "label": "Genset",
            "color": "amber",
            "width": 18,
            "height": 14,
            "image_data_url": _svg_data_url(clean_svg),
        },
    )
    assert created.status_code == 201
    preset = created.json()
    assert preset["label"] == "Genset"
    assert preset["image_mime"] == "image/svg+xml"
    assert preset["image_data"]

    # Duplicate label in same scope rejected
    dup = admin_client.post(
        "/api/v1/locations/map-presets",
        json={"scope": "site", "label": "Genset", "color": "blue", "width": 16, "height": 12},
    )
    assert dup.status_code == 409

    # Same label in different scope allowed
    floor_created = admin_client.post(
        "/api/v1/locations/map-presets",
        json={
            "scope": "floor",
            "label": "Genset",
            "color": "blue",
            "width": 12,
            "height": 10,
            "image_data_url": _png_data_url(),
        },
    )
    assert floor_created.status_code == 201

    # Admin can list presets filtered by scope
    site_list = admin_client.get("/api/v1/locations/map-presets?scope=site").json()
    assert [item["label"] for item in site_list] == ["Genset"]

    # Admin deletes preset
    deleted = admin_client.delete(f"/api/v1/locations/map-presets/{preset['id']}")
    assert deleted.status_code == 204


def test_map_preset_image_security_validation(admin_client):
    # > 300 KB rejected
    oversized = admin_client.post(
        "/api/v1/locations/map-presets",
        json={
            "scope": "site",
            "label": "Besar",
            "image_data_url": _png_data_url(305 * 1024),
        },
    )
    assert oversized.status_code == 413

    # Fake PNG magic bytes rejected
    fake_png = "data:image/png;base64," + base64.b64encode(b"NOT_A_PNG_FILE_12345").decode("ascii")
    bad_magic = admin_client.post(
        "/api/v1/locations/map-presets",
        json={"scope": "site", "label": "Palsu", "image_data_url": fake_png},
    )
    assert bad_magic.status_code == 422

    # Dangerous SVG payloads rejected
    for bad_svg in [
        '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
        '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)">'
        '<rect width="10" height="10"/></svg>',
        '<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg>&xxe;</svg>',
        '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.test/x.png"/></svg>',
    ]:
        resp = admin_client.post(
            "/api/v1/locations/map-presets",
            json={"scope": "site", "label": "XSS", "image_data_url": _svg_data_url(bad_svg)},
        )
        assert resp.status_code == 422


def test_subtypes_rooftop_area_umum_and_fiber_uplink(admin_client):
    site = admin_client.post("/api/v1/locations", json={"name": "Kompleks", "kind": "site"}).json()
    gedung = admin_client.post(
        "/api/v1/locations",
        json={"name": "Gedung Utama", "kind": "building", "parent_id": site["id"]},
    ).json()
    mess = admin_client.post(
        "/api/v1/locations",
        json={"name": "Mess 1", "kind": "building", "subtype": "mess", "parent_id": site["id"]},
    ).json()
    assert mess["subtype"] == "mess"

    # Invalid subtype on room rejected
    bad_sub = admin_client.post(
        "/api/v1/locations",
        json={"name": "Lantai 1", "kind": "floor", "subtype": "mess", "parent_id": gedung["id"]},
    )
    assert bad_sub.status_code == 422

    rooftop = admin_client.post(
        "/api/v1/locations",
        json={
            "name": "Dak Atap",
            "kind": "floor",
            "subtype": "rooftop",
            "parent_id": gedung["id"],
        },
    ).json()
    mess_floor = admin_client.post(
        "/api/v1/locations",
        json={"name": "Lantai 1", "kind": "floor", "parent_id": mess["id"]},
    ).json()

    # Site layout can bind building, mess, and rooftop floor
    layout_resp = admin_client.put(
        f"/api/v1/locations/{site['id']}/layout",
        json={
            "elements": [
                {
                    "id": "b1",
                    "kind": "building",
                    "label": "Gedung Utama",
                    "location_id": gedung["id"],
                    "x": 10,
                    "y": 10,
                    "width": 25,
                    "height": 20,
                },
                {
                    "id": "m1",
                    "kind": "mess",
                    "label": "Mess 1",
                    "location_id": mess["id"],
                    "x": 45,
                    "y": 10,
                    "width": 16,
                    "height": 14,
                },
                {
                    "id": "r1",
                    "kind": "rooftop",
                    "label": "Dak Atap",
                    "location_id": rooftop["id"],
                    "x": 12,
                    "y": 12,
                    "width": 18,
                    "height": 14,
                },
            ]
        },
    )
    assert layout_resp.status_code == 200

    # Device can be placed directly on a floor (Area Umum) and use fiber uplink_media
    core = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "Core-Router",
            "kind": "router",
            "address": "10.0.0.1",
            "room_id": mess_floor["id"],
            "network_role": "gateway",
            "uplink_type": "isp",
            "uplink_media": "fiber",
            "port_count": 8,
        },
    )
    assert core.status_code == 201
    core_data = core.json()
    assert core_data["room_id"] == mess_floor["id"]
    assert core_data["uplink_media"] == "fiber"

    ap = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "AP-Dak",
            "kind": "access_point",
            "address": "10.0.0.2",
            "room_id": rooftop["id"],
            "uplink_type": "device",
            "uplink_media": "fiber",
            "uplink_device_id": core_data["id"],
            "uplink_port_number": 1,
            "port_count": 2,
        },
    )
    assert ap.status_code == 201, ap.text
    assert ap.json()["uplink_media"] == "fiber"

    topo = admin_client.get("/api/v1/topology").json()
    edge = next(e for e in topo["edges"] if e["source_device_id"] == ap.json()["id"])
    assert edge["media"] == "fiber"


def test_map_layout_accepts_arbitrary_rotation_angles(admin_client):
    site = admin_client.post("/api/v1/locations", json={"name": "Kampus", "kind": "site"}).json()
    ok = admin_client.put(
        f"/api/v1/locations/{site['id']}/layout",
        json={
            "elements": [
                {
                    "id": "road-1",
                    "kind": "road",
                    "label": "Jalan Miring",
                    "x": 10,
                    "y": 10,
                    "width": 40,
                    "height": 8,
                    "rotation": 45,
                }
            ]
        },
    )
    assert ok.status_code == 200
    assert ok.json()["elements"][0]["rotation"] == 45

    bad = admin_client.put(
        f"/api/v1/locations/{site['id']}/layout",
        json={
            "elements": [
                {
                    "id": "road-1",
                    "kind": "road",
                    "label": "Jalan",
                    "x": 10,
                    "y": 10,
                    "width": 40,
                    "height": 8,
                    "rotation": 450,
                }
            ]
        },
    )
    assert bad.status_code == 422
