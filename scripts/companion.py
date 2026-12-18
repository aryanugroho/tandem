# Writes apps/desktop/src/companion-art.ts and crew-art.ts from the companion and crew frames on the design canvas.
# Run from the repository root: python3 -I scripts/companion.py path/to/tandem.wonderblok
import json, sys
from html import escape
d = json.load(open(sys.argv[1]))
def find(n, test):
    if isinstance(n, dict):
        if test(n): return n
        n = list(n.values())
    if isinstance(n, list):
        for v in n:
            r = find(v, test)
            if r: return r
def num(v): return ("%.2f" % v).rstrip("0").rstrip(".")
def colour(token):
    # The glint in an eye and the letter on the badge stay as drawn, whatever the theme.
    if token == "$surface": return "#fff"
    assert token.startswith("$"), token
    return f"var(--color-{token[1:]})"
def text(x, y, size, weight, fill, content):
    return f'<text x="{num(x)}" y="{num(y)}" font-size="{size}" font-weight="{weight}" fill="{fill}" text-anchor="middle">{escape(content)}</text>'
def draw(node):
    x, y = node.get("x", 0), node.get("y", 0)
    if node["type"] == "path":
        vx, vy, vw, vh = node["viewBox"]
        sx, sy = node["width"] / vw, node["height"] / vh
        out = f'<path d="{escape(node["geometry"])}" fill="{colour(node["fill"]) if node.get("fill") else "none"}"'
        if node.get("stroke"):
            out += f' stroke="{colour(node["stroke"])}" stroke-width="{num(node.get("strokeWidth", 1) / sx)}"'
        for key, attribute in (("strokeLinecap", "stroke-linecap"), ("strokeLinejoin", "stroke-linejoin")):
            if key in node: out += f' {attribute}="{node[key]}"'
        if node.get("strokeDash") == "dashed":
            out += f' stroke-dasharray="{num(3 / sx)} {num(2 / sx)}"'
        if "opacity" in node: out += f' opacity="{num(node["opacity"])}"'
        if (x, y, sx, sy, vx, vy) != (0, 0, 1, 1, 0, 0):
            out += f' transform="translate({num(x)} {num(y)}) scale({sx:.4f} {sy:.4f}) translate({num(-vx)} {num(-vy)})"'
        return out + "/>"
    if node["type"] == "ellipse":
        rx, ry = node["width"] / 2, node["height"] / 2
        eye = ' class="eye"' if node["name"] in ("eye", "glint") else ""
        opacity = f' opacity="{num(node["opacity"])}"' if "opacity" in node else ""
        return f'<ellipse{eye} cx="{num(x + rx)}" cy="{num(y + ry)}" rx="{num(rx)}" ry="{num(ry)}" fill="{colour(node["fill"])}"{opacity}/>'
    if node["type"] == "frame":
        r = node["width"] / 2
        return f'<circle cx="{num(x + r)}" cy="{num(y + r)}" r="{num(r)}" fill="{colour(node["fill"])}"/>' + text(x + r, y + r + 2.6, 7.5, 700, colour(node["children"][0]["fill"]), node["children"][0]["content"])
    assert node["type"] == "text", node
    return text(x + 3, y + 8, 10, 700, colour(node.get("fill", "$ink-2")), node["content"])

casts = [find(d, lambda n: n.get("id") == i) for i in ("1vswef", "r4wxXr")]
moods = {"idle": "idle", "ask": "ask", "ok": "ok", "sleep": "sleep"}
entries = []
for member in [m for cast in casts for m in cast["children"]]:
    states = find(member, lambda n: n.get("name") == "states")
    drawn = {}
    for state, mood in zip(states["children"], moods):
        frame = state["children"][0]
        assert frame["name"].endswith(mood) and frame["width"] == frame["height"] == 56, frame["name"]
        drawn[mood] = [draw(child) for child in frame["children"]]
    body = 0
    while all(len(v) > body and v[body] == drawn["idle"][body] for v in drawn.values()): body += 1
    said = []
    def walk(n):
        if n.get("name") not in ("states", "icons"):
            if n.get("type") == "text": said.append(n["content"])
            for c in n.get("children", []): walk(c)
    walk(member)
    role, name, about = said[:3]
    card = find(member, lambda n: n.get("fill") and any(c.get("content") == about for c in n.get("children", [])))
    entries.append((name.lower(), {"name": name, "role": role.title(), "about": about, "bg": colour(card["fill"]), "body": "".join(drawn["idle"][:body]), "moods": {m: "".join(v[body:]) for m, v in drawn.items()}}))
out = "// Written from the design canvas (frame HwLEQN). Draw there, then run this again; do not edit by hand.\n"
out += "export const cast = {\n" + "".join(f"  {key}: {json.dumps(value, ensure_ascii=False)},\n" for key, value in entries) + "} as const;\n"
open("apps/desktop/src/companion-art.ts", "w").write(out)
print([k for k, _ in entries], len(out))

# The crew frame (JaYCzK): each hat is the layers drawn over the body, on a 112 px canvas; the faces are 56 px.
crew = find(d, lambda n: n.get("id") == "JaYCzK")
body_layers = ("facet", "eye", "glint", "light")
worn = {}
for who in crew["children"]:
    if who["name"] not in ("Duo", "Miko", "Kura"): continue
    for hat in who["children"]:
        if hat["name"] == "Tandem Bot": continue
        art = find(hat, lambda n: n.get("name") == "art")["children"][0]
        layers = [draw(child) for child in art["children"] if child["name"] not in body_layers]
        assert layers, hat["name"]
        worn.setdefault(who["name"].lower(), {})[hat["name"]] = '<g transform="scale(0.5)">' + "".join(layers) + "</g>"
out = "// Written from the design canvas (frame JaYCzK). Draw there, then run scripts/companion.py again; do not edit by hand.\n"
out += "export const hats = {\n" + "".join(f"  {key}: {json.dumps(value, ensure_ascii=False)},\n" for key, value in worn.items()) + "} as const;\n"
open("apps/desktop/src/crew-art.ts", "w").write(out)
print(len(out))
