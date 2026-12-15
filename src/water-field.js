// The still shape of a body of water: how deep it is, how it flows and where its
// shore runs. The brook's bed, the reeds' roots and the fluid all read it, so it
// stands apart from the water that draws (src/render/water.js).

// Resting bathymetry and a prescribed channel current. The GPU evolves perturbations
// on this steady flow; this is a shallow-water model, not a volumetric Navier–Stokes solve.
export function sampleWaterField(config, x, z) {
  const { size, radius, depth, flow = 0, obstacles = [] } = config;
  let shore;
  // A body can describe its own shoreline: metres inside the water at a local
  // point, negative on dry ground.
  if (config.shore) shore = config.shore(x, z);
  else if (radius) shore = radius - Math.hypot(x, z);
  else {
    const bank = 0.045 * Math.sin(z * 1.7) + 0.025 * Math.sin(z * 4.1 + 0.7);
    shore = size[0] * 0.5 - Math.abs(x) - bank;
  }
  if (config.hole) shore = Math.min(shore, Math.hypot(x, z) - config.hole);
  for (const rock of obstacles)
    shore = Math.min(shore, Math.hypot(x - rock.x, z - rock.z) - rock.radius);
  if (shore <= 0) return [0, 0, 0, 0];
  const ramp = config.ramp ?? (radius ? 0.16 : 0.72),
    depthAt = depth * Math.min(1, Math.max(0.025, shore / ramp));
  let vx = 0,
    vz = flow * (0.28 + 0.72 * Math.min(1, shore / 0.8));
  // Potential-flow deflection around stones; wake eddies add local circulation.
  for (const rock of obstacles) {
    const dx = x - rock.x,
      dz = z - rock.z;
    const r2 = Math.max(dx * dx + dz * dz, rock.radius * rock.radius);
    const strength = (flow * rock.radius * rock.radius) / (r2 * r2);
    vx -= strength * 2 * dx * dz;
    vz += strength * (dx * dx - dz * dz);
    const wakeZ = dz - rock.radius * 3.5;
    const eddy = Math.exp(-(dx * dx * 3 + wakeZ * wakeZ) / 0.3) * flow * 0.7;
    vx -= wakeZ * eddy;
    vz += dx * eddy;
  }
  return [depthAt, vx, vz, 1];
}
