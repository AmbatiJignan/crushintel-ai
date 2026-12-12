import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const _tmpMatrix = new THREE.Matrix4();
const _tmpPos = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();
const _tmpEuler = new THREE.Euler();
const _tmpScale = new THREE.Vector3();
const _tmpColor = new THREE.Color();

export function applyVertexColor(
  geo: THREE.BufferGeometry,
  colorHex: string | number
): THREE.BufferGeometry {
  _tmpColor.set(colorHex);
  const count = geo.attributes.position.count;
  const arr = new Float32Array(count * 3);
  const r = _tmpColor.r;
  const g = _tmpColor.g;
  const b = _tmpColor.b;
  for (let i = 0; i < count; i++) {
    const idx = i * 3;
    arr[idx] = r;
    arr[idx + 1] = g;
    arr[idx + 2] = b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

export function buildTransformedBox(
  sx: number,
  sy: number,
  sz: number,
  px: number,
  py: number,
  pz: number,
  rx = 0,
  ry = 0,
  rz = 0,
  colorHex?: string
): THREE.BufferGeometry {
  const geo = UNIT_BOX.clone();
  _tmpPos.set(px, py, pz);
  _tmpEuler.set(rx, ry, rz);
  _tmpQuat.setFromEuler(_tmpEuler);
  _tmpScale.set(sx, sy, sz);
  _tmpMatrix.compose(_tmpPos, _tmpQuat, _tmpScale);
  geo.applyMatrix4(_tmpMatrix);
  if (colorHex !== undefined) {
    applyVertexColor(geo, colorHex);
  }
  return geo;
}

export function composeWorldMatrix(
  parentPos: [number, number, number],
  parentRotY: number,
  localPos: [number, number, number],
  localRot: [number, number, number] = [0, 0, 0],
  scale: [number, number, number] = [1, 1, 1]
): THREE.Matrix4 {
  const parentMat = new THREE.Matrix4();
  const localMat = new THREE.Matrix4();
  parentMat.compose(
    new THREE.Vector3(parentPos[0], parentPos[1], parentPos[2]),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, parentRotY, 0)),
    new THREE.Vector3(1, 1, 1)
  );
  localMat.compose(
    new THREE.Vector3(localPos[0], localPos[1], localPos[2]),
    new THREE.Quaternion().setFromEuler(
      new THREE.Euler(localRot[0], localRot[1], localRot[2])
    ),
    new THREE.Vector3(scale[0], scale[1], scale[2])
  );
  return parentMat.multiply(localMat);
}

export function normalizeAndMergeGeometries(
  list: THREE.BufferGeometry[],
  withVertexColor: boolean
): THREE.BufferGeometry | null {
  if (list.length === 0) return null;
  const prepared: THREE.BufferGeometry[] = [];
  for (let i = 0; i < list.length; i++) {
    const src = list[i];
    const g = src.index ? src.toNonIndexed() : src.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) {
      const count = g.attributes.position.count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    if (withVertexColor && !g.attributes.color) {
      applyVertexColor(g, '#ffffff');
    } else if (!withVertexColor && g.attributes.color) {
      g.deleteAttribute('color');
    }
    prepared.push(g);
    src.dispose();
  }
  const merged = mergeGeometries(prepared, false);
  for (let i = 0; i < prepared.length; i++) {
    prepared[i].dispose();
  }
  return merged;
}
