def _setup_building_with_two_floors(admin_client):
    site = admin_client.post("/api/v1/locations", json={"name": "Kampus Utama", "kind": "site"}).json()
    building_a = admin_client.post(
        "/api/v1/locations",
        json={"name": "Gedung Kantor", "kind": "building", "parent_id": site["id"], "sort_order": 1},
    ).json()
    building_b = admin_client.post(
        "/api/v1/locations",
        json={"name": "Gedung Dormi", "kind": "building", "parent_id": site["id"], "sort_order": 2},
    ).json()
    floor_a1 = admin_client.post(
        "/api/v1/locations",
        json={"name": "Lantai 1", "kind": "floor", "parent_id": building_a["id"], "sort_order": 1},
    ).json()
    floor_a2 = admin_client.post(
        "/api/v1/locations",
        json={"name": "Lantai 2", "kind": "floor", "parent_id": building_a["id"], "sort_order": 2},
    ).json()
    floor_b1 = admin_client.post(
        "/api/v1/locations",
        json={"name": "Lantai 1", "kind": "floor", "parent_id": building_b["id"], "sort_order": 1},
    ).json()
    return site, building_a, building_b, floor_a1, floor_a2, floor_b1


def test_list_locations_uses_id_tie_breaker_for_identical_floor_names(admin_client):
    _, _, _, floor_a1, _, floor_b1 = _setup_building_with_two_floors(admin_client)

    rows = admin_client.get("/api/v1/locations").json()
    floor_ones = [row["id"] for row in rows if row["kind"] == "floor" and row["name"] == "Lantai 1"]
    assert floor_ones == [floor_a1["id"], floor_b1["id"]]


def test_update_room_name_and_parent_syncs_parent_map_layout(admin_client):
    _, _, _, floor_a1, floor_a2, _ = _setup_building_with_two_floors(admin_client)
    room = admin_client.post(
        "/api/v1/locations",
        json={"name": "Lab Lama", "kind": "room", "parent_id": floor_a1["id"], "sort_order": 1},
    ).json()

    saved = admin_client.put(
        f"/api/v1/locations/{floor_a1['id']}/layout",
        json={
            "canvas_width": 1600,
            "canvas_height": 1000,
            "grid_size": 2,
            "elements": [
                {
                    "id": f"room-{room['id']}",
                    "kind": "room",
                    "label": "Lab Lama",
                    "category": "office",
                    "shape": "rect",
                    "location_id": room["id"],
                    "x": 10,
                    "y": 10,
                    "width": 30,
                    "height": 30,
                    "rotation": 0,
                }
            ],
        },
    )
    assert saved.status_code == 200

    renamed = admin_client.patch(
        f"/api/v1/locations/{room['id']}",
        json={"name": "Lab Baru", "sort_order": 3},
    )
    assert renamed.status_code == 200
    assert renamed.json()["name"] == "Lab Baru"
    assert renamed.json()["sort_order"] == 3

    layouts = admin_client.get("/api/v1/locations/layouts").json()
    floor_a1_layout = next(item for item in layouts if item["location_id"] == floor_a1["id"])
    assert floor_a1_layout["elements"][0]["label"] == "Lab Baru"

    moved = admin_client.patch(
        f"/api/v1/locations/{room['id']}",
        json={"parent_id": floor_a2["id"]},
    )
    assert moved.status_code == 200
    assert moved.json()["parent_id"] == floor_a2["id"]

    layouts_after = admin_client.get("/api/v1/locations/layouts").json()
    floor_a1_after = next(item for item in layouts_after if item["location_id"] == floor_a1["id"])
    assert floor_a1_after["elements"] == []
