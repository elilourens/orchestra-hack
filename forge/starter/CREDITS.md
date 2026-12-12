# Credits: forge starter library

Personal, non-commercial project. Every asset here is original work generated for this project; no third-party models, textures or fonts ship in these files.

- **Pipeline:** each model was built by a Claude model writing a Blender 4.2 Python script against the forge kit (`forge/bpy/kit.py`), run headless in Blender, baked into a single atlas (512 px colour, 256 px metal/roughness, 256 px emission) and exported as GLB. The forge then normalised the frame, stripped metadata and applied meshopt compression.
- **Models:** the `model` field in each `<slug>.json` names the script-writing model (claude-opus-5-5, claude-sonnet-5-5 or claude-fable-5-2).
- **BlendKit:** the frost wyvern crossbow came from a run where a list of free BlendKit parts was offered; the model used none of them, so no BlendKit asset is included.
- **Licence:** the generated meshes and textures are project assets with no third-party rights attached.

## Weapons imported from the bpy bake-off

| slug | name | script model |
| --- | --- | --- |
| brass-jaw-revolver | Brass Jaw Revolver | claude-sonnet-5-5 |
| scrapbone-hammer | Scrapbone Hammer | claude-fable-5-2 |
| frost-wyvern-crossbow | Frost Wyvern Crossbow | claude-sonnet-5-5 |
| cinder-plasma-minigun | Cinder Plasma Minigun | claude-opus-5-5 |
| rimefang-ice-staff | Rimefang Ice Staff | claude-fable-5-2 |
