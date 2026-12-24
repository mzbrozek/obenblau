"""blender -b -P tools/blender/poster.py -- DATA.npz OUT.png WIDTH SAMPLES"""
import bpy, sys, json, math, numpy as np
from mathutils import Vector, noise as mn
from bpy_extras.object_utils import world_to_camera_view
a = sys.argv[sys.argv.index("--") + 1:]; d = np.load(a[0]); meta = json.load(open(a[0] + ".json")); WPX, SPP = int(a[2]), int(a[3]); LENS, ALT, NN, AIMY, AIME = (float(v) for v in (a[4].split(',') if len(a) > 4 else ('58', '5.6', '1239000', '1.0', '2670800'))); C = float(d["C"]) / 1000; VE = 1.4
bpy.ops.wm.read_factory_settings(use_empty=True); sc = bpy.context.scene
def grid(name, z, step=1):
    H, W = z.shape; y, x = np.mgrid[0:H, 0:W]; co = np.stack([(x - W / 2) * C * step, (H / 2 - y) * C * step, z / 1000 * VE], -1).reshape(-1, 3).astype("f4")
    i = (y[:-1, :-1] * W + x[:-1, :-1]).ravel(); q = np.stack([i, i + W, i + W + 1, i + 1], 1).astype("i4"); m = bpy.data.meshes.new(name); m.vertices.add(len(co)); m.vertices.foreach_set("co", co.ravel()); m.loops.add(q.size); m.loops.foreach_set("vertex_index", q.ravel()); m.polygons.add(len(q)); m.polygons.foreach_set("loop_start", np.arange(0, q.size, 4, dtype="i4")); m.update(); m.validate(); o = bpy.data.objects.new(name, m); sc.collection.objects.link(o); return o
z = d["z"]; H, W = z.shape; ter = grid("terrain", z); at = ter.data.color_attributes.new("col", "FLOAT_COLOR", "POINT"); at.data.foreach_set("color", np.dstack([d["col"], np.ones((H, W))]).astype("f4").ravel()); ter.data.shade_smooth()
def mat(name):
    m = bpy.data.materials.new(name); m.use_nodes = True; n = m.node_tree.nodes; n.clear(); return m, n, m.node_tree.links, n.new("ShaderNodeOutputMaterial")
m, n, l, o = mat("terrain"); b = n.new("ShaderNodeBsdfPrincipled"); v = n.new("ShaderNodeVertexColor"); v.layer_name = "col"; b.inputs["Roughness"].default_value = .75; l.new(v.outputs[0], b.inputs["Base Color"]); l.new(b.outputs[0], o.inputs[0]); ter.data.materials.append(m)
# Fog: closed body whose upper face is the forecast surface plus long swells
s = 3; t = d["top"][::s, ::s].astype("f8").copy(); p = d["prob"][::s, ::s]; h, w = t.shape; rng = np.random.default_rng(11)
def fbm(cells, sx=1.0):
    gy, gx = int(h / cells) + 4, int(w / (cells * sx)) + 4; g = rng.random((gy, gx)); yy, xx = np.mgrid[0:h, 0:w]; fy, fx = yy / cells, xx / (cells * sx); iy, ix = fy.astype(int), fx.astype(int); u, k = fx - ix, fy - iy; u, k = u * u * u * (u * (u * 6 - 15) + 10), k * k * k * (k * (k * 6 - 15) + 10); return (g[iy, ix] * (1 - u) + g[iy, ix + 1] * u) * (1 - k) + (g[iy + 1, ix] * (1 - u) + g[iy + 1, ix + 1] * u) * k - .5
t += fbm(36, 1.8) * 150 + (1 - np.abs(fbm(13, 2.0) * 2)) * 60 + fbm(6, 1.6) * 52 + fbm(2.8, 1.3) * 26 + fbm(1.5) * 10; k = np.clip((p - .2) / .35, 0, 1); t = 150 + (t - 150) * k * k * (3 - 2 * k)
t[0, :] = t[-1, :] = t[:, 0] = t[:, -1] = -100; fog = grid("fog", t, s); fog.data.shade_smooth(); 
sk = fog.modifiers.new("s", "SOLIDIFY"); fog.modifiers.remove(sk)
bm_v = len(fog.data.vertices); bot = grid("fogbottom", np.full((2, 2), -100.0), 1); bot.data.vertices.foreach_set("co", np.array([[-(w / 2) * C * s, (h / 2) * C * s, -.1 * VE], [(w / 2 - 1) * C * s, (h / 2) * C * s, -.1 * VE], [-(w / 2) * C * s, -(h / 2 - 1) * C * s, -.1 * VE], [(w / 2 - 1) * C * s, -(h / 2 - 1) * C * s, -.1 * VE]], "f4").ravel())
bpy.ops.object.select_all(action="DESELECT"); bot.select_set(True); fog.select_set(True); bpy.context.view_layer.objects.active = fog; bpy.ops.object.join()
m, n, l, o = mat("fog"); vs = n.new("ShaderNodeVolumeScatter"); vs.inputs["Color"].default_value = (.985, .988, .995, 1); vs.inputs["Density"].default_value = 9.0; vs.inputs["Anisotropy"].default_value = .35; l.new(vs.outputs[0], o.inputs["Volume"]); fog.data.materials.clear(); fog.data.materials.append(m)
az, alt = math.radians(133.12), math.radians(5.72); 
sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN")); sun.data.energy = 5.2; sun.data.angle = math.radians(.6); sun.data.color = (1, .60, .33); dv = Vector((math.sin(az) * math.cos(alt), math.cos(az) * math.cos(alt), math.sin(alt) * VE)); sun.rotation_euler = dv.to_track_quat("Z", "Y").to_euler(); sc.collection.objects.link(sun)
wd = bpy.data.worlds.new("w"); sc.world = wd; wd.use_nodes = True; n, l = wd.node_tree.nodes, wd.node_tree.links; bg = n["Background"]; tc = n.new("ShaderNodeTexCoord"); sp = n.new("ShaderNodeSeparateXYZ"); r = n.new("ShaderNodeValToRGB"); l.new(tc.outputs["Generated"], sp.inputs[0]); l.new(sp.outputs[2], r.inputs[0]); l.new(r.outputs[0], bg.inputs[0]); r.color_ramp.interpolation = "B_SPLINE"; e = r.color_ramp.elements
e[0].position, e[0].color = 0, (.80, .60, .50, 1); e[1].position, e[1].color = 1, (.018, .085, .36, 1)
for pos, c in ((.022, (.66, .58, .60, 1)), (.075, (.34, .47, .70, 1)), (.19, (.075, .225, .60, 1))): x = e.new(pos); x.color = c
bg.inputs[1].default_value = .72
cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam")); sc.collection.objects.link(cam); sc.camera = cam; cam.data.lens = LENS; cam.data.sensor_fit = "HORIZONTAL"; cam.data.clip_end = 900
P = lambda e_, n_, h_: Vector((((e_ - meta["E0"]) / 1000) - W * C / 2, H * C / 2 - (meta["N1"] - n_) / 1000, h_ * VE)); cam.location = P(2676500, NN, ALT); aim = P(AIME, 1186000, AIMY); cam.rotation_euler = (aim - cam.location).to_track_quat("-Z", "Y").to_euler()
sc.render.engine = "CYCLES"; pr = bpy.context.preferences.addons["cycles"].preferences; pr.compute_device_type = "METAL"; pr.get_devices(); [setattr(x, "use", x.type == "METAL") for x in pr.devices]; cy = sc.cycles; cy.device = "GPU"; cy.samples = SPP; cy.use_denoising = True; cy.volume_bounces = 14; cy.max_bounces = 16; cy.diffuse_bounces = 3; cy.sample_clamp_indirect = 6
sc.render.resolution_x = WPX; sc.render.resolution_y = round(WPX * 1.4142); sc.render.resolution_percentage = 100; sc.view_settings.view_transform = "AgX"; sc.view_settings.look = "AgX - Medium High Contrast"; sc.view_settings.exposure = .62; sc.render.filepath = a[1]; sc.render.image_settings.file_format = "PNG"
bpy.context.view_layer.update(); dg = bpy.context.evaluated_depsgraph_get(); lab = []
for nme, c, r_, pub, ok in meta["peaks"]:
    q = Vector(((c - W / 2) * C, (H / 2 - r_) * C, float(z[r_, c]) / 1000 * VE)); u = world_to_camera_view(sc, cam, q); hit = sc.ray_cast(dg, cam.location, ((q + Vector((0, 0, .06))) - cam.location).normalized(), distance=(q - cam.location).length - .5); vis = not (hit[0] and hit[4] == ter); lab.append(dict(name=nme, elev=pub, x=u.x, y=1 - u.y, depth=u.z, visible=vis, ok=ok, clear=pub > float(d["top"][r_, c])))
json.dump(lab, open(a[1] + ".labels.json", "w"), ensure_ascii=False, indent=0); print("LABELS", [(x["name"], round(x["x"], 2), round(x["y"], 2), x["visible"]) for x in lab if 0 < x["x"] < 1 and x["depth"] > 0])
bpy.ops.render.render(write_still=True)
