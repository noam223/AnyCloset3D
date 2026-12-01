# Licenses

| Asset | Source | License |
|---|---|---|
| Meadow 2 HDRI, 1k (`hdri/meadow_2_1k.hdr`) | https://polyhaven.com/a/meadow_2 | CC0 1.0 |
| Exterior view rendered from that HDRI during the bake | same | CC0 1.0 |
| three.js r170 (`vendor/three`, including KTX2Loader and the Zstd decoder) | https://github.com/mrdoob/three.js | MIT (`vendor/three/LICENSE`) |
| three-gpu-pathtracer 0.0.23 (`vendor/pathtracer/index.module.js`) | https://github.com/gkjohnson/three-gpu-pathtracer | MIT. Loaded only after צילום ריאליסטי. WebGL tracer, not the WebGPU build. |
| three-mesh-bvh 0.7.8 | https://github.com/gkjohnson/three-mesh-bvh | MIT. Loaded with the path tracer. |
| three.js r128 GLTFExporter (`vendor/GLTFExporter.js`) | https://github.com/mrdoob/three.js — examples/js/exporters/GLTFExporter.js | MIT. Local patch: one canvas per embedded image so textures are not aliased. |
| Blender 4.2 LTS | https://www.blender.org | GPL. The application is not shipped. Baked images and glTF are the user's scene. |
| Oak floor / plaster maps already in this repository (`images/oak-floor*.jpg`, `images/wall-plaster-normal.jpg`) | ambientCG and the existing AnyCloset texture set, as noted in `engine-core.js` | CC0 where stated in that file. They are embedded in the exported glTF from the user's project. |

No paid API and no new cloud account is required for the bake.
