def test_advisor_requires_authentication(client):
    res = client.post("/api/v1/advisor/chat", json={"question": "Where am I wasting electricity?", "history": []})
    assert res.status_code == 401


def test_advisor_local_fallback_works_without_openai_key(auth_client, monkeypatch):
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)

    empty_res = auth_client.post(
        "/api/v1/advisor/chat",
        json={"question": "Where am I wasting the most electricity?", "history": []},
    )
    assert empty_res.status_code == 200
    empty_data = empty_res.json()
    assert empty_data["model"] == "syncspace-local"
    assert "Next steps" in empty_data["answer"]

    create_res = auth_client.post(
        "/api/v1/rooms/",
        json={
            "name": "Server Room A",
            "block": "Core Block",
            "zone_type": "lab",
            "area_sqm": 45.0,
            "appliances": [
                {"name": "Split AC", "power_watts": 2000.0, "load_factor": 0.8, "standby_watts": 50.0},
            ],
        },
    )
    assert create_res.status_code == 201

    populated_res = auth_client.post(
        "/api/v1/advisor/chat",
        json={"question": "Which rooms should I check first?", "history": []},
    )
    assert populated_res.status_code == 200
    populated_data = populated_res.json()
    assert populated_data["model"] == "syncspace-local"
    assert "Server Room A" in populated_data["answer"]
    assert "planning estimates" in populated_data["answer"].lower()
