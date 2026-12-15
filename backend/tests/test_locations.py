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


def test_layout_supports_partition_wall_and_custom_l_cut(admin_client):
    _, _, _, floor_a1, _, _ = _setup_building_with_two_floors(admin_client)
    room = admin_client.post(
        "/api/v1/locations",
        json={"name": "Ruang L", "kind": "room", "parent_id": floor_a1["id"]},
    ).json()

    saved = admin_client.put(
        f"/api/v1/locations/{floor_a1['id']}/layout",
        json={
            "canvas_width": 1600,
            "canvas_height": 1000,
            "grid_size": 2,
            "elements": [
                {
                    "id": "room-l",
                    "kind": "room",
                    "label": "Ruang L",
                    "category": "office",
                    "shape": "l_top_left",
                    "location_id": room["id"],
                    "x": 10,
                    "y": 10,
                    "width": 40,
                    "height": 40,
                    "rotation": 0,
                    "cut_x": 35,
                    "cut_y": 65,
                },
                {
                    "id": "part-1",
                    "kind": "partition",
                    "label": "Sekat Triplek",
                    "category": "default",
                    "shape": "rect",
                    "location_id": None,
                    "x": 25,
                    "y": 10,
                    "width": 1,
                    "height": 25,
                    "rotation": 0,
                },
                {
                    "id": "wall-1",
                    "kind": "wall",
                    "label": "Dinding Utama",
                    "category": "default",
                    "shape": "rect",
                    "location_id": None,
                    "x": 10,
                    "y": 50,
                    "width": 40,
                    "height": 1.2,
                    "rotation": 0,
                },
            ],
        },
    )
    assert saved.status_code == 200
    body = saved.json()
    assert body["elements"][0]["cut_x"] == 35
    assert body["elements"][0]["cut_y"] == 65
    assert body["elements"][1]["kind"] == "partition"
    assert body["elements"][2]["kind"] == "wall"


def test_renovation_endpoints_require_admin(viewer_client):
    split_res = viewer_client.post(
        "/api/v1/locations/1/split",
        json={"new_room_name": "Ruang Rapat B"},
    )
    assert split_res.status_code == 403

    merge_res = viewer_client.post(
        "/api/v1/locations/1/merge",
        json={"source_room_id": 2},
    )
    assert merge_res.status_code == 403


def test_split_and_merge_room_moves_devices_atomically(admin_client):
    _, _, _, floor_a1, floor_a2, _ = _setup_building_with_two_floors(admin_client)
    room_a = admin_client.post(
        "/api/v1/locations",
        json={"name": "Ruang Rapat", "kind": "room", "parent_id": floor_a1["id"], "sort_order": 1},
    ).json()
    other_floor_room = admin_client.post(
        "/api/v1/locations",
        json={"name": "Ruang Lt 2", "kind": "room", "parent_id": floor_a2["id"]},
    ).json()

    dev_stay = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "AP Rapat Barat",
            "kind": "access_point",
            "address": "10.30.1.1",
            "prometheus_job": "icmp",
            "prometheus_target": "10.30.1.1",
            "room_id": room_a["id"],
            "location": room_a["name"],
            "port_count": 1,
            "uplink_type": "isp",
        },
    ).json()
    dev_move = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "Switch Rapat Timur",
            "kind": "switch",
            "address": "10.30.1.2",
            "prometheus_job": "icmp",
            "prometheus_target": "10.30.1.2",
            "room_id": room_a["id"],
            "location": room_a["name"],
            "port_count": 8,
            "uplink_type": "device",
            "uplink_device_id": dev_stay["id"],
            "uplink_port_number": 1,
        },
    ).json()

    split_res = admin_client.post(
        f"/api/v1/locations/{room_a['id']}/split",
        json={
            "new_room_name": "Ruang Rapat B",
            "rename_original": "Ruang Rapat A",
            "move_device_ids": [dev_move["id"]],
        },
    )
    assert split_res.status_code == 201
    split_data = split_res.json()
    assert split_data["original_room"]["name"] == "Ruang Rapat A"
    assert split_data["new_room"]["name"] == "Ruang Rapat B"
    assert split_data["moved_device_count"] == 1

    dev_stay_after = admin_client.get(f"/api/v1/devices/{dev_stay['id']}").json()
    dev_move_after = admin_client.get(f"/api/v1/devices/{dev_move['id']}").json()
    assert dev_stay_after["room_id"] == room_a["id"]
    assert dev_stay_after["location"] == "Ruang Rapat A"
    assert dev_move_after["room_id"] == split_data["new_room"]["id"]
    assert dev_move_after["location"] == "Ruang Rapat B"

    duplicate_split = admin_client.post(
        f"/api/v1/locations/{room_a['id']}/split",
        json={"new_room_name": "Ruang Rapat B"},
    )
    assert duplicate_split.status_code == 409

    diff_floor_merge = admin_client.post(
        f"/api/v1/locations/{room_a['id']}/merge",
        json={"source_room_id": other_floor_room["id"]},
    )
    assert diff_floor_merge.status_code == 422

    merge_res = admin_client.post(
        f"/api/v1/locations/{room_a['id']}/merge",
        json={
            "source_room_id": split_data["new_room"]["id"],
            "merged_name": "Ruang Rapat B",
        },
    )
    assert merge_res.status_code == 200
    merge_data = merge_res.json()
    assert merge_data["merged_room"]["name"] == "Ruang Rapat B"
    assert merge_data["removed_room_id"] == split_data["new_room"]["id"]
    assert merge_data["moved_device_count"] == 1

    dev_move_merged = admin_client.get(f"/api/v1/devices/{dev_move['id']}").json()
    assert dev_move_merged["room_id"] == room_a["id"]
    assert dev_move_merged["location"] == "Ruang Rapat B"


def test_create_building_without_parent_auto_attaches_single_site(admin_client):
    first = admin_client.post(
        "/api/v1/locations",
        json={"name": "Gedung A", "kind": "building", "parent_id": None},
    )
    assert first.status_code == 201
    b1 = first.json()
    assert b1["kind"] == "building"
    assert b1["parent_id"] is not None

    second = admin_client.post(
        "/api/v1/locations",
        json={"name": "Gedung B", "kind": "building"},
    )
    assert second.status_code == 201
    b2 = second.json()
    assert b2["parent_id"] == b1["parent_id"]

    locations = admin_client.get("/api/v1/locations").json()
    sites = [item for item in locations if item["kind"] == "site"]
    assert len(sites) == 1
    assert sites[0]["id"] == b1["parent_id"]


def test_layout_allows_custom_kind_on_site_and_floor(admin_client):
    building = admin_client.post(
        "/api/v1/locations",
        json={"name": "Gedung Serbaguna", "kind": "building"},
    ).json()
    floor = admin_client.post(
        "/api/v1/locations",
        json={"name": "Lantai 1", "kind": "floor", "parent_id": building["id"]},
    ).json()

    site_put = admin_client.put(
        f"/api/v1/locations/{building['parent_id']}/layout",
        json={
            "canvas_width": 1600,
            "canvas_height": 1000,
            "grid_size": 2,
            "elements": [
                {
                    "id": "custom-pos",
                    "kind": "custom",
                    "label": "Pos Satpam",
                    "category": "#f97316",
                    "x": 10,
                    "y": 15,
                    "width": 12,
                    "height": 10,
                }
            ],
        },
    )
    assert site_put.status_code == 200
    assert site_put.json()["elements"][0]["kind"] == "custom"

    floor_put = admin_client.put(
        f"/api/v1/locations/{floor['id']}/layout",
        json={
            "canvas_width": 1600,
            "canvas_height": 1000,
            "grid_size": 2,
            "elements": [
                {
                    "id": "custom-panel",
                    "kind": "custom",
                    "label": "Panel Listrik",
                    "category": "#0284c7",
                    "x": 20,
                    "y": 25,
                    "width": 8,
                    "height": 8,
                }
            ],
        },
    )
    assert floor_put.status_code == 200
    assert floor_put.json()["elements"][0]["label"] == "Panel Listrik"


def test_delete_floor_cascade_removes_empty_rooms_and_blocks_if_device_present(admin_client):
    _, building_a, _, floor_a1, floor_a2, _ = _setup_building_with_two_floors(admin_client)
    room_empty = admin_client.post(
        "/api/v1/locations",
        json={"name": "Ruang Kosong", "kind": "room", "parent_id": floor_a2["id"]},
    ).json()
    admin_client.put(
        f"/api/v1/locations/{floor_a2['id']}/layout",
        json={
            "canvas_width": 1600,
            "canvas_height": 1000,
            "grid_size": 2,
            "elements": [
                {
                    "id": f"room-{room_empty['id']}",
                    "kind": "room",
                    "label": "Ruang Kosong",
                    "category": "office",
                    "shape": "rect",
                    "location_id": room_empty["id"],
                    "x": 10,
                    "y": 10,
                    "width": 30,
                    "height": 30,
                    "rotation": 0,
                }
            ],
        },
    )

    # Tanpa cascade tetap ditolak karena ada ruangan
    non_cascade = admin_client.delete(f"/api/v1/locations/{floor_a2['id']}")
    assert non_cascade.status_code == 409

    # Dengan cascade=true, lantai kosong dan ruangannya ikut terhapus
    cascade_ok = admin_client.delete(f"/api/v1/locations/{floor_a2['id']}?cascade=true")
    assert cascade_ok.status_code == 204
    remaining_ids = {row["id"] for row in admin_client.get("/api/v1/locations").json()}
    assert floor_a2["id"] not in remaining_ids
    assert room_empty["id"] not in remaining_ids
    assert building_a["id"] in remaining_ids

    # Lantai yang ruangannya masih memiliki perangkat ditolak (409)
    room_busy = admin_client.post(
        "/api/v1/locations",
        json={"name": "Ruang Server", "kind": "room", "parent_id": floor_a1["id"]},
    ).json()
    dev_res = admin_client.post(
        "/api/v1/devices",
        json={
            "name": "Switch L1",
            "kind": "switch",
            "address": "10.99.0.10",
            "room_id": room_busy["id"],
            "location": room_busy["name"],
            "prometheus_job": "none",
            "port_count": 8,
            "uplink_type": "isp",
        },
    )
    assert dev_res.status_code == 201

    cascade_blocked = admin_client.delete(f"/api/v1/locations/{floor_a1['id']}?cascade=true")
    assert cascade_blocked.status_code == 409
