import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // The bill reader opens these by name, so the build doesn't find them on its own: the two models, and the library
  // that runs them (Linux only, which is what Vercel uses). Without them the build passes but scanning fails.
  outputFileTracingIncludes: { "/api/scan": ["./models/*.onnx", "./models/chars.txt", "./node_modules/onnxruntime-node/bin/napi-v6/linux/x64/*"] },
};

export default nextConfig;
