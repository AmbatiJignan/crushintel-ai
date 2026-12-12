# Vision test photos

- These are public web photos for PRIVATE development testing only. Tag them `PUBLIC_SAMPLE`.
- Confirm each photo's source and licence before showing it publicly. Do not use photos showing identifiable people or number plates in the demo or the PDF.
- Image files are git-ignored on purpose.
- Prefer one vehicle per image (crop two-vehicle photos), plus a few undamaged cars and a few blurry or unclear photos.

## labels.json (write your own ground truth BEFORE running the model)

```json
{
  "example_front.jpg": {"zone": "front_bumper", "additional_zones": ["right_front"], "severity": "severe"}
}
```

zone is the primary damaged zone: front_bumper, rear_bumper, left_front, right_front, left_door,
right_door, left_rear, right_rear, roof, none_visible or unclear.
severity is minor, moderate, severe or unclear.
