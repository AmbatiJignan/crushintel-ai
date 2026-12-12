import glob
from pathlib import Path
from app.services.document_service import extract_facts

for f in sorted(glob.glob("data/fir_samples/*.txt")):
    r = extract_facts(Path(f).read_text(encoding="utf-8"), "TEST")
    print("\n==", Path(f).name, r.extraction_status, "cached=", r.cached)
    for s in r.statements:
        print(" ", s.party, "| speed", s.claimed_speed_kmh, s.speed_unit_stated,
              s.speed_reference, "| brake", s.brake_point_m,
              "| zones", s.own_vehicle_zone, "/", s.other_vehicle_zone,
              "|", s.source_language, "verified", s.quote_verified)
        print("    quote:", s.source_quote[:80])
    print("  notes:", r.ambiguity_notes)