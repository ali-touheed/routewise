import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';

const DAF_MODEL_URL = '/src/assets/models/daf_xf105.fbx';

let cachedTruckPromise: Promise<THREE.Group> | null = null;

function normalizeDafModel(raw: THREE.Group): THREE.Group {
  const wrapper = new THREE.Group();

  // Ensure crisp readable lighting on every mesh/material of the low-poly FBX
  raw.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      const mesh = child as THREE.Mesh;
      mesh.castShadow = false;
      mesh.receiveShadow = false;

      const upgradeMat = (mat: THREE.Material): THREE.Material => {
        if (mat instanceof THREE.MeshPhongMaterial || mat instanceof THREE.MeshLambertMaterial) {
          const baseColor = mat.color ? mat.color.clone() : new THREE.Color('#E2E8F0');
          // Slightly brighten very dark materials so silhouette reads clearly over satellite imagery
          const hsl = { h: 0, s: 0, l: 0 };
          baseColor.getHSL(hsl);
          if (hsl.l < 0.08 && !mat.map) {
            baseColor.setHSL(hsl.h, hsl.s, 0.16);
          }
          return new THREE.MeshStandardMaterial({
            color: baseColor,
            map: mat.map ?? null,
            roughness: 0.48,
            metalness: 0.22,
            side: THREE.DoubleSide,
          });
        }
        if (mat instanceof THREE.MeshStandardMaterial) {
          const cloned = mat.clone();
          cloned.side = THREE.DoubleSide;
          return cloned;
        }
        return mat;
      };

      if (Array.isArray(mesh.material)) {
        mesh.material = mesh.material.map(upgradeMat);
      } else if (mesh.material) {
        mesh.material = upgradeMat(mesh.material);
      }
    }
  });

  // Compute initial bounds to orient longest horizontal axis along Z (forward = -Z / North)
  const box = new THREE.Box3().setFromObject(raw);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  // Center raw at origin
  raw.position.set(-center.x, -center.y, -center.z);
  wrapper.add(raw);

  // Align the truck's longest horizontal axis along Z and flip 180° so the front cab points forward (-Z / North)
  const axisAlignY = size.x > size.z * 1.15 ? Math.PI / 2 : 0;
  wrapper.rotation.y = axisAlignY + Math.PI;

  // Re-measure after orientation alignment & scale uniformly to 3.2 units long
  wrapper.updateMatrixWorld(true);
  const alignedBox = new THREE.Box3().setFromObject(wrapper);
  const alignedSize = new THREE.Vector3();
  const alignedCenter = new THREE.Vector3();
  alignedBox.getSize(alignedSize);
  alignedBox.getCenter(alignedCenter);

  const maxSpan = Math.max(alignedSize.x, alignedSize.y, alignedSize.z, 0.001);
  const targetSpan = 3.2;
  const s = targetSpan / maxSpan;

  const root = new THREE.Group();
  wrapper.scale.setScalar(s);
  wrapper.position.set(
    -alignedCenter.x * s,
    -alignedBox.min.y * s,
    -alignedCenter.z * s
  );
  root.add(wrapper);
  return root;
}

function loadDafModelOnce(): Promise<THREE.Group> {
  if (!cachedTruckPromise) {
    const loader = new FBXLoader();
    cachedTruckPromise = new Promise<THREE.Group>((resolve, reject) => {
      loader.load(
        DAF_MODEL_URL,
        (obj) => {
          try {
            const normalized = normalizeDafModel(obj);
            resolve(normalized);
          } catch (err) {
            reject(err);
          }
        },
        undefined,
        (err) => reject(err)
      );
    });
  }
  return cachedTruckPromise;
}

interface DafTruck3DMarkerProps {
  headingDeg: number;
  isMoving: boolean;
}

/**
 * Renders the uploaded `source/low poly DAF xf105.fbx` 3D truck model on a transparent
 * high-DPI Three.js canvas rotating smoothly to the live road bearing angle.
 */
export const DafTruck3DMarker: React.FC<DafTruck3DMarkerProps> = ({
  headingDeg,
  isMoving,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const truckPivotRef = useRef<THREE.Group | null>(null);
  const renderFnRef = useRef<(() => void) | null>(null);
  const headingRef = useRef(headingDeg);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');

  headingRef.current = headingDeg;

  // Mount Three.js scene & load cached DAF XF105 FBX once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let disposed = false;
    let renderer: THREE.WebGLRenderer | null = null;
    let scene: THREE.Scene | null = null;

    try {
      const cssSize = 56;
      scene = new THREE.Scene();

      // Slight elevated isometric/top-down angle so cab depth, roof, windshield & wheels read crisply
      const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 40);
      camera.position.set(0, 6.2, 2.3);
      camera.lookAt(0, 0.45, 0);

      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(cssSize, cssSize);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.setClearColor(0x000000, 0);

      container.innerHTML = '';
      container.appendChild(renderer.domElement);

      // Studio-grade daylight lighting matching satellite imagery
      const hemi = new THREE.HemisphereLight(0xf8fafc, 0x334155, 1.45);
      scene.add(hemi);

      const sun = new THREE.DirectionalLight(0xffffff, 2.0);
      sun.position.set(4, 8, 5);
      scene.add(sun);

      const rim = new THREE.DirectionalLight(0xdbeafe, 0.85);
      rim.position.set(-4, 4, -5);
      scene.add(rim);

      // Soft translucent ground shadow disc directly under the truck
      const shadowGeo = new THREE.CircleGeometry(1.45, 28);
      shadowGeo.rotateX(-Math.PI / 2);
      const shadowMat = new THREE.MeshBasicMaterial({
        color: 0x0f172a,
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
      });
      const shadowDisc = new THREE.Mesh(shadowGeo, shadowMat);
      shadowDisc.position.y = 0.01;
      scene.add(shadowDisc);

      const pivot = new THREE.Group();
      scene.add(pivot);
      truckPivotRef.current = pivot;

      const doRender = () => {
        if (!renderer || !scene || disposed) return;
        // Clockwise geographic bearing (0 = North/-Z, 90 = East/+X)
        pivot.rotation.y = (-headingRef.current * Math.PI) / 180;
        renderer.render(scene, camera);
      };
      renderFnRef.current = doRender;

      loadDafModelOnce()
        .then((template) => {
          if (disposed) return;
          const instance = template.clone(true);
          pivot.add(instance);
          setStatus('ready');
          doRender();
        })
        .catch(() => {
          if (!disposed) setStatus('error');
        });
    } catch {
      setStatus('error');
    }

    return () => {
      disposed = true;
      renderFnRef.current = null;
      truckPivotRef.current = null;
      if (renderer) {
        renderer.dispose();
        renderer.domElement.remove();
      }
      if (scene) {
        scene.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            const m = obj as THREE.Mesh;
            m.geometry?.dispose();
          }
        });
      }
    };
  }, []);

  // Re-render smoothly whenever live heading updates (zero React DOM churn)
  useEffect(() => {
    renderFnRef.current?.();
  }, [headingDeg]);

  return (
    <div className="relative flex items-center justify-center pointer-events-none select-none w-[56px] h-[56px]">
      {isMoving && (
        <span
          className="absolute rounded-full bg-[#12304F]/20 animate-ping"
          style={{ width: 28, height: 28, animationDuration: '2s' }}
        />
      )}

      {/* Real Three.js DAF XF105 FBX canvas */}
      <div
        ref={mountRef}
        className={`relative z-10 w-[56px] h-[56px] drop-shadow-[0_4px_8px_rgba(15,23,42,0.35)] ${
          status === 'ready' ? 'opacity-100' : 'opacity-0'
        }`}
      />

      {/* Fallback SVG shown briefly during load or if WebGL fails */}
      {status !== 'ready' && (
        <div
          className="absolute inset-0 flex items-center justify-center drop-shadow-[0_4px_10px_rgba(15,23,42,0.45)]"
          style={{ transform: `rotate(${headingDeg}deg)` }}
        >
          <svg width="28" height="44" viewBox="0 0 30 46" fill="none">
            <rect
              x="8.5"
              y="9"
              width="13"
              height="11"
              rx="3"
              fill="#12304F"
              stroke="#FFFFFF"
              strokeWidth="1.2"
            />
            <rect x="10.5" y="10.5" width="9" height="3.2" rx="1" fill="#93C5FD" />
            <rect
              x="8"
              y="21.5"
              width="14"
              height="22"
              rx="2.2"
              fill="#FFFFFF"
              stroke="#12304F"
              strokeWidth="1.5"
            />
          </svg>
        </div>
      )}
    </div>
  );
};
