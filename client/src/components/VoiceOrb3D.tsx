"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";

interface VoiceOrb3DProps {
  active?: boolean;
  size?: number;
  label?: string;
}

/**
 * Interactive Three.js 3D Acoustic Particle Orb rendered in English Light Maroon
 * (#8B3D52 / #C48395) and Warm Ivory (#FAF8F8). Responds to pointer tilt and active call state.
 */
export function VoiceOrb3D({
  active = false,
  size = 210,
  label = "Telugu Acoustic Core",
}: VoiceOrb3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
    camera.position.z = 3.35;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(size, size);
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const group = new THREE.Group();
    scene.add(group);

    // Inner wireframe icosahedron
    const icoGeo = new THREE.IcosahedronGeometry(0.95, 2);
    const icoMat = new THREE.MeshBasicMaterial({
      color: 0x8b3d52,
      wireframe: true,
      transparent: true,
      opacity: 0.24,
    });
    const icoMesh = new THREE.Mesh(icoGeo, icoMat);
    group.add(icoMesh);

    // Fibonacci sphere particle cloud
    const count = 520;
    const positions = new Float32Array(count * 3);
    const basePositions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);

    const c1 = new THREE.Color("#732F42");
    const c2 = new THREE.Color("#B76B7E");
    const c3 = new THREE.Color("#E5CCD4");

    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < count; i++) {
      const y = 1 - (i / (count - 1)) * 2;
      const radiusAtY = Math.sqrt(1 - y * y);
      const theta = goldenAngle * i;
      const r = 1.12;
      const x = Math.cos(theta) * radiusAtY * r;
      const z = Math.sin(theta) * radiusAtY * r;
      const py = y * r;

      positions[i * 3] = x;
      positions[i * 3 + 1] = py;
      positions[i * 3 + 2] = z;

      basePositions[i * 3] = x;
      basePositions[i * 3 + 1] = py;
      basePositions[i * 3 + 2] = z;

      const mix = i % 5 === 0 ? c3 : i % 2 === 0 ? c1 : c2;
      colors[i * 3] = mix.r;
      colors[i * 3 + 1] = mix.g;
      colors[i * 3 + 2] = mix.b;
    }

    const particleGeo = new THREE.BufferGeometry();
    particleGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    particleGeo.setAttribute("color", new THREE.BufferAttribute(colors, 3));

    const particleMat = new THREE.PointsMaterial({
      size: 0.045,
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
    });
    const particles = new THREE.Points(particleGeo, particleMat);
    group.add(particles);

    // Orbital halo ring
    const ringGeo = new THREE.TorusGeometry(1.36, 0.008, 12, 96);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xa8596e,
      transparent: true,
      opacity: 0.32,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = Math.PI / 2.6;
    ring.rotation.y = 0.25;
    group.add(ring);

    let pointerX = 0;
    let pointerY = 0;
    const onMove = (e: MouseEvent) => {
      const rect = container.getBoundingClientRect();
      pointerX = ((e.clientX - rect.left) / rect.width - 0.5) * 0.6;
      pointerY = ((e.clientY - rect.top) / rect.height - 0.5) * 0.6;
    };
    container.addEventListener("mousemove", onMove);

    let rafId = 0;
    const clock = new THREE.Clock();

    const animate = () => {
      const t = clock.getElapsedTime();
      const isLive = activeRef.current;
      const speed = isLive ? 2.8 : 1.05;
      const amp = isLive ? 0.14 : 0.045;

      const posAttr = particleGeo.getAttribute("position") as THREE.BufferAttribute;
      for (let i = 0; i < count; i++) {
        const bx = basePositions[i * 3];
        const by = basePositions[i * 3 + 1];
        const bz = basePositions[i * 3 + 2];
        const wave = Math.sin(t * speed + bx * 3.1 + by * 2.7) * amp;
        const scale = 1 + wave;
        posAttr.setXYZ(i, bx * scale, by * scale, bz * scale);
      }
      posAttr.needsUpdate = true;

      group.rotation.y += (isLive ? 0.011 : 0.004) + (pointerX - group.rotation.y) * 0.02;
      group.rotation.x += (pointerY - group.rotation.x) * 0.03;
      icoMesh.rotation.y -= 0.003;
      ring.rotation.z += isLive ? 0.012 : 0.004;
      icoMat.opacity = isLive ? 0.38 : 0.2;

      renderer.render(scene, camera);
      rafId = requestAnimationFrame(animate);
    };

    animate();

    return () => {
      cancelAnimationFrame(rafId);
      container.removeEventListener("mousemove", onMove);
      icoGeo.dispose();
      icoMat.dispose();
      particleGeo.dispose();
      particleMat.dispose();
      ringGeo.dispose();
      ringMat.dispose();
      renderer.dispose();
    };
  }, [size]);

  return (
    <div className="relative flex flex-col items-center justify-center">
      <div
        className="relative flex items-center justify-center rounded-full"
        style={{
          width: size,
          height: size,
          background:
            "radial-gradient(circle at center, rgba(168, 89, 110, 0.14) 0%, rgba(244, 239, 240, 0) 70%)",
        }}
      >
        <div ref={mountRef} style={{ width: size, height: size }} />
      </div>
      {label && (
        <span className="mt-1 inline-flex items-center gap-1.5 rounded-full border border-[#E5D6DA] bg-[#FAF8F8] px-3 py-0.5 text-[11px] font-semibold tracking-wide text-[#732F42]">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              active ? "animate-ping bg-[#15803D]" : "bg-[#98485D]"
            }`}
          />
          {label}
        </span>
      )}
    </div>
  );
}
