# Credits: forge starter library

Personal, non-commercial project. Every asset here was generated for this project; no third-party models, textures or fonts ship in these files.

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

## Generated with the live forge pipeline

| kind | slug | name | script model | tris |
| --- | --- | --- | --- | --- |
| weapon | bonesaw-shotgun | Hunter's Bonesaw | claude-opus-5-5 | 4302 |
| weapon | ectoplasm-ghost-pistol | Ectoplasm Revenant | claude-opus-5-5 | 4828 |
| weapon | gravedigger-blunderbuss | Gravedigger's Wake | claude-opus-5-5 | 3022 |
| weapon | plague-beak-crossbow | Pestilent Corvid | claude-opus-5-5 | 5248 |
| weapon | rebar-harpoon-gun | Outboard Gutspear | claude-opus-5-5 | 2964 |
| weapon | road-flare-launcher | Roadside Sunburst | claude-opus-5-5 | 2656 |
| weapon | rusty-nailgun-smg | Rust Drum Riveter | claude-opus-5-5 | 5266 |
| weapon | silver-exorcist-revolver | Absolution Silver | claude-opus-5-5 | 3964 |
| weapon | tally-mark-sniper | Tallyman's Last Word | claude-opus-5-5 | 3676 |
| character | hazmat-scavenger | Hazmat Scavenger | claude-opus-5-5 | 9200 |
| character | longcoat-zombie-hunter | Bandolier Gravewarden | claude-opus-5-5 | 6192 |
| character | night-shift-nurse | Night Shift Nurse | claude-opus-5-5 | 8770 |
| character | rain-slicker-corgi | Corgi Slicker Survivor | claude-opus-5-5 | 7944 |

## Imported from the fal image-to-3D bake-off

These came from the separate fal3d bake-off (concept image to mesh on fal.ai) and are used under the providers' output terms. The concept images were generated for the project; no third-party models or textures were used as inputs.

| kind | slug | name | fal model |
| --- | --- | --- | --- |
| weapon | fal-croc-revolver | Gatorjaw Six | fal-ai/hyper3d/rodin/v2.5/fast |
| weapon | fal-goblin-hammer | Bonecrag Maul | fal-ai/hyper3d/rodin/v2.5/fast |
| weapon | fal-plasma-minigun | Ember Gatling | meshy/t2.5/image-to-3d |
| weapon | fal-frost-crossbow | Rimewing Arbalest | fal-ai/hyper3d/rodin/v2.5/fast |
| character | fal-wasteland-scavenger | Ashland Scavenger | fal-ai/hyper3d/rodin/v2.5/fast |
