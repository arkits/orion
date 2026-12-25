import {
  GLSL3,
  Mesh,
  NoBlending,
  OrthographicCamera,
  RawShaderMaterial,
  Scene,
  type IUniform,
  type WebGLRenderTarget,
  type WebGLRenderer,
} from 'three';
import { BufferGeometry, Float32BufferAttribute } from 'three';
import { FULLSCREEN_VERT } from './shaders/common.ts';

const triangle = new BufferGeometry();
triangle.setAttribute('position', new Float32BufferAttribute(new Float32Array(9), 3));
const camera = new OrthographicCamera();
const scene = new Scene();
const mesh = new Mesh(triangle);
mesh.frustumCulled = false;
scene.add(mesh);

/** One full-screen shader. */
export class Pass {
  readonly material: RawShaderMaterial;

  constructor(
    fragmentShader: string,
    readonly uniforms: Record<string, IUniform>,
    defines: Record<string, unknown> = {},
  ) {
    this.material = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: `precision highp float;\n${FULLSCREEN_VERT}`,
      fragmentShader,
      uniforms,
      defines,
      depthTest: false,
      depthWrite: false,
      blending: NoBlending,
    });
  }

  render(renderer: WebGLRenderer, target: WebGLRenderTarget | null, layer = 0): void {
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(target, layer);
    mesh.material = this.material;
    renderer.render(scene, camera);
    renderer.autoClear = autoClear;
  }

  dispose(): void {
    this.material.dispose();
  }
}
