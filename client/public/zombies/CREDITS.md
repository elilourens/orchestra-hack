# CREDITS — zombies

## zombie.glb

- Source model: "Zombie" by Quaternius, from the Zombie Apocalypse Kit.
  - Model page: https://poly.pizza/m/VlXjG0N8Eg
  - Pack page: https://quaternius.com/packs/zombieapocalypsekit.html
  - Licence: CC0 1.0 Universal (public domain dedication). Attribution is not required; it is given anyway.
- Downloaded file: https://static.poly.pizza/c4002f69-6979-42e8-ad6e-2f4e14fc3a9d.glb (sha256 `3afd2837b117f264afd037a350759b96d6f837fc9b381cca35cf6796b4bab09d`, pinned in the build script).

## Changes made for this project

`scripts/zombies-build.mjs` rebuilds `zombie.glb` from the pinned source:

- keeps six clips and renames them: Idle → idle, Walk → walk, Run_Arms → run, Punch → attack, HitReact → hit, Death → death; drops the rest and the duplicated armature-prefixed copies;
- merges the eyelid mesh into the body (one skinned draw call per zombie);
- adds emissive eye spheres parented to the head bone, placed from the dark eye-socket texels of the atlas;
- adds `ZombieFar`, a simplified skinned copy of the body used for mid and far LOD;
- darkens and desaturates the palette texture and quantises it to 64 colours;
- resamples animation, prunes, dedups and compresses with meshopt (EXT_meshopt_compression).

Per-kind tints, glow colour, hit flash and the death sink are applied at runtime in `client/src/zombies/`.
