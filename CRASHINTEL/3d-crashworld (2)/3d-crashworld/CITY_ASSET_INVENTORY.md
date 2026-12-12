# CRASHINTEL AI — City Asset Inventory

All implemented 3D assets across the 3000m × 3000m connected Indian city (`1 unit = 1 metre`). Vehicles are strictly excluded.

## Terrain & Water ([NaturalTerrain.tsx](file:///d:/3d-crashworld/src/components/terrain/NaturalTerrain.tsx), [TerrainHeight.ts](file:///d:/3d-crashworld/src/city/TerrainHeight.ts))
- `3000m × 3000m` sculpted terrain mesh (`280 × 280` segments, height range `-5.33m` to `+152.77m`) with ridged perimeter hills, road corridor grading, and seamless multi-scale PBR detail textures
- Depth-tinted Eastern Lake, River Channel, and South-East Park Pond (`WATER_SURFACE_Y = -1.4m`) with animated ripple normal map
- Paved Stone Lakefront Promenade retaining wall and railing
- `460` instanced hillside & coastal rocks/boulders

## Road Network, Bridges & Flyovers ([RoadNetwork.tsx](file:///d:/3d-crashworld/src/components/roads/RoadNetwork.tsx), [RoadNetworkData.ts](file:///d:/3d-crashworld/src/city/RoadNetworkData.ts))
- **26 continuous curves** across all road categories (`national_highway`, `state_highway`, `arterial`, `secondary`, `commercial`, `residential`, `industrial`, `service`, `flyover`, `ramp`, `bridge`, `hill_road`, `connecting`) and **8 structured intersection nodes** (`INTERSECTION_NODES`)
- **Central 5-Way Monument Roundabout** (`r = 26m–46m`) with stepped civic spire and 5 zebra crossings
- **5 Elevated Structures**: `Central Elevated Flyover Viaduct`, `Cyber-Towers Cross Overpass`, `Flyover West Loop Entry Ramp`, `Flyover East Loop Exit Ramp`, and `Godavari East Riverfront Multi-Span Bridge` with ground-anchored T-piers
- **1 Depressed Underpass**: `Cyber-Gate Vehicular Underpass` with concrete retaining walls & overhead boulevard deck
- **Road Details**: world-scale asphalt PBR textures, W-beam steel crash barriers, painted white/yellow lane lines, directional lane arrows, stop lines, zebra crossings, manholes, cat's eyes, and speed-limit signs

## Buildings & Public Infrastructure ([IndianCityBuildings.tsx](file:///d:/3d-crashworld/src/components/buildings/IndianCityBuildings.tsx), [BuildingLayoutData.ts](file:///d:/3d-crashworld/src/city/BuildingLayoutData.ts))
- **160 road-aligned buildings** across **18 archetypes** with 0 road/water overlaps:
  - Hero Landmarks: `signature_spire` (124m), `it_park_twin` (with skybridge), `government_bhavan` (colonnade + civic dome + flag mast), `shopping_mall`, `hotel_tower`, `hospital`, `school_campus`, `transit_terminal`, `petrol_station` (no vehicles), `fire_station`, `police_station`
  - Procedural CBD skyscrapers, commercial retail shopfronts with awnings & fascias, high-rise/mid-rise apartments with 3D balcony railings & rooftop water tanks/solar panels, independent Indian houses with compound walls & gate pillars, warehouses, and factories

## Vehicles, Driving & Racing Assets (Phases 8–11 + Fortuner & Mercedes GLB Integration)
- **Toyota Fortuner Legender 4x4 (Uploaded GLB)** ([ToyotaFortunerLegender.tsx](file:///d:/3d-crashworld/src/components/vehicles/ToyotaFortunerLegender.tsx)) — Extracted from `fortuner.zip` into `public/assets/models/vehicles/fortuner/` (`fortuner_legender.glb`, `28,669,372` bytes, `276` meshes / `407,312` tris / `40` PBR materials), Pearl White + Attitude Black dual-tone body, working front steer knuckles (`Front_Left`/`Front_Right`), 4-wheel spin (`*_Spin`), RHD cabin with Optitron cluster & animated `Steering_Wheel`, animated front wipers, transparent tinted windows, and functional LED lighting
- **Mercedes-Benz GLS 580 4MATIC (Converted Uploaded GLB — Replaces BMW)** ([MercedesGls580.tsx](file:///d:/3d-crashworld/src/components/vehicles/MercedesGls580.tsx)) — Extracted from `32-mercedes-benz-gls-580-2020.zip` and converted via Blender 5.2 from `uploads_files_2787791_Mercedes+Benz+GLS+580.blend` into `public/assets/models/vehicles/mercedes/mercedes_gls_580.glb` (`9,507,544` bytes, `14` semantic component meshes / `17` PBR materials, uniform scale `0.3685` to `5.212m × 2.145m × 1.823m` at `Y=0`), Polar White finish, multi-spoke AMG wheels with independent steer & spin pivots, LHD cabin (`Interior_Cabin`), clear laminated `Windshield_Front`, tinted `Windows_Side_Rear`, and dynamic headlight/taillight emissives
- **Outer City Perimeter & Highway Welcome Gates** ([CityBoundariesAndCircuit.tsx](file:///d:/3d-crashworld/src/components/roads/CityBoundariesAndCircuit.tsx)) — `perimeter-ring-west`, `perimeter-ring-south`, 140 perimeter guard posts/rails, NH-65 West & East Entrance Arch Gates
- **CRASHINTEL GP International Circuit** (`2149m` closed loop, FIA red/white kerbs, gravel run-off, Start/Finish gantry, P1/P2 grid, 8 checkpoint gates)
- **Procedural Audio Synthesizer** ([VehicleAudioEngine.ts](file:///d:/3d-crashworld/src/audio/VehicleAudioEngine.ts)) & **Tire Skid/Smoke/Spray Instanced Effects** ([TireEffects.tsx](file:///d:/3d-crashworld/src/components/vehicles/TireEffects.tsx))

## Vegetation & Street Furniture ([IndianVegetation.tsx](file:///d:/3d-crashworld/src/components/vegetation/IndianVegetation.tsx), [CityInfrastructure.tsx](file:///d:/3d-crashworld/src/components/infrastructure/CityInfrastructure.tsx))

- Instanced Neem canopy trees, heritage Banyan trees, Coconut palms, and colorful median flowering shrubs
- Instanced streetlights (illuminated at Night), green overhead highway gantries, junction traffic signals, glass bus shelters, manholes, cat's eyes, and speed-limit signs
