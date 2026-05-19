export type Palette = {
  name: string;
  colors: Array<[number, number, number]>;
};

export const palettes: Palette[] = [
  {
    name: "Void Neon",
    colors: [
      [0.05, 0.98, 0.95],
      [0.23, 0.56, 1.0],
      [0.7, 0.28, 1.0],
      [1.0, 0.25, 0.6],
      [1.0, 0.95, 0.2],
    ],
  },
  {
    name: "Solar Rift",
    colors: [
      [1.0, 0.44, 0.16],
      [1.0, 0.75, 0.18],
      [0.25, 0.12, 0.86],
      [0.05, 0.8, 1.0],
      [0.96, 0.98, 1.0],
    ],
  },
  {
    name: "Arctic Pulse",
    colors: [
      [0.75, 0.95, 1.0],
      [0.37, 0.7, 1.0],
      [0.07, 0.44, 0.92],
      [0.03, 0.17, 0.52],
      [0.56, 1.0, 0.92],
    ],
  },
  {
    // Exact hex: #ff00ff magenta, #00ffff cyan, #ffff00 yellow
    name: "Cyberpunk",
    colors: [
      [1.0,  0.0,  1.0],  // #ff00ff magenta
      [0.0,  1.0,  1.0],  // #00ffff cyan
      [1.0,  1.0,  0.0],  // #ffff00 yellow
      [0.5,  0.0,  1.0],  // deep violet (bridge)
      [0.0,  1.0,  0.5],  // spring green (bridge)
    ],
  },
  {
    // Deep reds → orange → yellow → white-hot core
    name: "Solar Flare",
    colors: [
      [0.78, 0.02, 0.0],  // deep crimson
      [1.0,  0.28, 0.0],  // orange
      [1.0,  0.78, 0.0],  // amber
      [1.0,  1.0,  0.72], // white-hot
      [0.92, 0.1,  0.04], // hot red
    ],
  },
  {
    // Exact hex: #000080 navy, #00ced1 turquoise, #4682b4 steel blue
    name: "Deep Sea",
    colors: [
      [0.0,   0.0,   0.502], // #000080 navy
      [0.0,   0.808, 0.820], // #00ced1 dark turquoise
      [0.275, 0.510, 0.706], // #4682b4 steel blue
      [0.0,   0.42,  0.65],  // ocean mid (bridge)
      [0.53,  0.81,  0.98],  // pale sky (bridge)
    ],
  },
  {
    // Exact hex: #ff4500 orange-red, #228b22 forest green, #8b0000 dark red
    name: "Forest Fire",
    colors: [
      [1.0,   0.271, 0.0],   // #ff4500 orange-red
      [0.133, 0.545, 0.133], // #228b22 forest green
      [0.545, 0.0,   0.0],   // #8b0000 dark red
      [1.0,   0.6,   0.0],   // ember amber (bridge)
      [0.2,   0.08,  0.0],   // charcoal (bridge)
    ],
  },
  {
    // Pure luminance gradient — no colour saturation
    name: "Monochrome",
    colors: [
      [1.0,  1.0,  1.0],  // white
      [0.72, 0.72, 0.72], // light grey
      [0.45, 0.45, 0.45], // mid grey
      [0.22, 0.22, 0.22], // dark grey
      [0.6,  0.6,  0.6],  // medium grey
    ],
  },
  {
    // #5e00ff violet → #00fff7 cyan → #ebff00 yellow → #ff00dd magenta
    name: "Electric Lotus",
    colors: [
      [0.369, 0.0,   1.0  ],  // #5e00ff deep violet
      [0.0,   1.0,   0.969],  // #00fff7 electric cyan
      [0.922, 1.0,   0.0  ],  // #ebff00 chartreuse
      [1.0,   0.0,   0.867],  // #ff00dd hot magenta
    ],
  },
  {
    // #ff4e00 orange-red → #ff9a00 amber → #f9d423 gold → #ff2e00 hot-red
    name: "Solar Flare",
    colors: [
      [1.0,   0.306, 0.0  ],  // #ff4e00 orange-red
      [1.0,   0.604, 0.0  ],  // #ff9a00 amber
      [0.976, 0.831, 0.137],  // #f9d423 gold
      [1.0,   0.180, 0.0  ],  // #ff2e00 hot-red
    ],
  },
  {
    // #0f0c29 near-black → #302b63 deep violet → #24243e midnight → #00ebff ice
    name: "Deep Void",
    colors: [
      [0.059, 0.047, 0.161],  // #0f0c29 near-black
      [0.188, 0.169, 0.388],  // #302b63 deep violet
      [0.141, 0.141, 0.243],  // #24243e midnight
      [0.0,   0.922, 1.0  ],  // #00ebff ice cyan
    ],
  },
  {
    // #11998e teal → #38ef7d mint → #dce35b lime → #45b649 forest
    name: "Acid Forest",
    colors: [
      [0.067, 0.600, 0.557],  // #11998e teal
      [0.220, 0.937, 0.490],  // #38ef7d mint green
      [0.863, 0.890, 0.357],  // #dce35b lime yellow
      [0.271, 0.714, 0.286],  // #45b649 forest green
    ],
  },
];
