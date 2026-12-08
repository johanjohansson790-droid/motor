export interface GraphicsCapabilities {
  webgl2: boolean;
  webgpu: boolean;
  isSoftwareRenderer: boolean;
  rendererLabel: string;
}

const SOFTWARE_RENDERER_RE =
  /swiftshader|llvmpipe|softpipe|software|mesa offscreen|basic render/i;

function formatRendererName(raw: string): string {
  if (/swiftshader/i.test(raw)) return 'WebGL 2 · SwiftShader (Software)';
  if (/llvmpipe|softpipe/i.test(raw)) return 'WebGL 2 · Mesa Software';

  // Unwrap Chromium ANGLE wrapper: "ANGLE (Vendor, Device Name (...), Backend)"
  let cleaned = raw.trim();
  const angleMatch = cleaned.match(/^ANGLE\s*\([^,]+,\s*([^,)]+)/i);
  if (angleMatch?.[1]) {
    cleaned = angleMatch[1].trim();
  }
  // Remove noisy Direct3D / OpenGL / Vulkan trailing tags
  cleaned = cleaned
    .replace(/\s+(Direct3D\d+|OpenGL|Vulkan|Metal|vs_\d+_\d+).*$/i, '')
    .trim();

  if (cleaned.length > 34) {
    const cut = cleaned.lastIndexOf(' ', 33);
    cleaned = `${cleaned.slice(0, cut > 16 ? cut : 33)}…`;
  }
  return cleaned.length > 0 ? `WebGL 2 · ${cleaned}` : 'WebGL 2';
}

let cachedCapabilities: GraphicsCapabilities | null = null;

/**
 * Lightweight zero-dependency GPU/WebGL2/WebGPU probe so Settings and 3D Studio can
 * report active rendering hardware transparently without eagerly loading Three.js.
 */
export function detectGraphicsCapabilities(): GraphicsCapabilities {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return {
      webgl2: false,
      webgpu: false,
      isSoftwareRenderer: false,
      rendererLabel: 'SSR',
    };
  }
  if (cachedCapabilities) return cachedCapabilities;

  const webgpu = 'gpu' in navigator;
  try {
    const testCanvas = document.createElement('canvas');
    const gl = testCanvas.getContext('webgl2');
    const webgl2 = Boolean(gl);
    let isSoftwareRenderer = false;
    let rendererLabel = webgl2 ? 'WebGL 2' : '2D Canvas Fallback';

    if (gl) {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      if (dbg) {
        const name = gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL);
        if (typeof name === 'string' && name.length > 0) {
          isSoftwareRenderer = SOFTWARE_RENDERER_RE.test(name);
          rendererLabel = formatRendererName(name);
        }
      }
      // Explicitly release the temporary probe context so we never consume GPU slots
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }

    cachedCapabilities = { webgl2, webgpu, isSoftwareRenderer, rendererLabel };
    return cachedCapabilities;
  } catch {
    cachedCapabilities = {
      webgl2: false,
      webgpu,
      isSoftwareRenderer: false,
      rendererLabel: '2D Canvas Fallback',
    };
    return cachedCapabilities;
  }
}
