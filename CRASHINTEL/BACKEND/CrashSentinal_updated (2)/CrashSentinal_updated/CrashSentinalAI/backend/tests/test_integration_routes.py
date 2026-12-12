from fastapi.testclient import TestClient


def test_case_number_crud_and_reports_history_endpoints(client: TestClient):
    create_resp = client.post(
        "/api/cases",
        json={
            "accident_type": "rear_end",
            "location_text": "NH-16 Integration Test Corridor",
            "road_condition": "dry",
            "data_origin": "USER_UPLOADED",
            "accident_description": "Mercedes struck Fortuner rear bumper.",
            "vehicle_a_model": "toyota_fortuner",
            "vehicle_b_model": "mercedes_gls_580",
        },
    )
    assert create_resp.status_code == 201, create_resp.text
    created = create_resp.json()
    case_num = created["case_number"]
    assert created["data_origin"] == "USER_UPLOADED"

    # Lookup by persistent case_number (CI-2026-XXXX) as well as integer id
    get_by_num = client.get(f"/api/cases/{case_num}")
    assert get_by_num.status_code == 200
    assert get_by_num.json()["id"] == created["id"]

    # Partial update via PATCH using case_number
    patch_resp = client.patch(
        f"/api/cases/{case_num}",
        json={"road_condition": "wet", "weather": "rain"},
    )
    assert patch_resp.status_code == 200
    assert patch_resp.json()["road_condition"] == "wet"
    assert patch_resp.json()["weather"] == "rain"

    # List evidence & reports archive endpoint
    ev_resp = client.get(f"/api/cases/{case_num}/evidence")
    assert ev_resp.status_code == 200
    assert ev_resp.json() == []

    rep_resp = client.get("/api/reports")
    assert rep_resp.status_code == 200
    assert isinstance(rep_resp.json(), list)

    # Delete case cleanly via case_number
    del_resp = client.delete(f"/api/cases/{case_num}")
    assert del_resp.status_code == 200
    assert del_resp.json()["deleted"] is True

    after_del = client.get(f"/api/cases/{case_num}")
    assert after_del.status_code == 404
