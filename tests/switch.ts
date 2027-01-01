/** A switch that puts one of two nets on the output jack's net; `properties` as the file has them. */
export const withSwitch = (source: string, properties = " {}") =>
  `${source.trimEnd()}
  - id: TONE_SW
    kind: switch
    name: TONE_SW
    sourceTypeName: Circuit.Switch
    origin:
      x: 400
      y: 80
    rotation: 0
    flipped: false
    terminals:
${[["common", "common", 6, 20, 0], ["a", "throw", 5, -20, -10], ["b", "throw", 0, -20, 10]]
  .map(([name, role, node, x, y]) => `      - name: ${name}
        role: ${role}
        node: ${node}
        position:
          x: ${400 + Number(x)}
          y: ${80 + Number(y)}`)
  .join("\n")}
    properties:${properties}
`;
