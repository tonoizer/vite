/**
 * Body of a function that turns a loaded remote (`__mf_m__`) into the namespace
 * its `import()` resolves with. Runs in the browser, so it stays ES5-friendly.
 */
export const remoteNamespaceInteropCode =
  `  if (!__mf_m__ || !__mf_m__.__moduleExports) {\n` +
  `    if (__mf_m__ && __mf_m__.default && typeof __mf_m__.default === "object" && __mf_m__.default.__esModule) {\n` +
  `      var __mf_nested_e__ = __mf_m__.default;\n` +
  `      var __mf_nested_ns__ = Object.create(null);\n` +
  `      Object.defineProperty(__mf_nested_ns__, Symbol.toStringTag, { value: "Module" });\n` +
  `      Object.keys(__mf_nested_e__).forEach(function(k) { if (k !== "__esModule") __mf_nested_ns__[k] = __mf_nested_e__[k] });\n` +
  `      if ("default" in __mf_nested_e__) __mf_nested_ns__.default = __mf_nested_e__.default;\n` +
  `      return __mf_nested_ns__;\n` +
  `    }\n` +
  `    var __mf_flat_ns__ = Object.create(null);\n` +
  `    Object.defineProperty(__mf_flat_ns__, Symbol.toStringTag, { value: "Module" });\n` +
  `    var __mf_src__ = __mf_m__;\n` +
  `    if (__mf_src__ && __mf_src__.default && typeof __mf_src__.default === "object" && __mf_src__.default.__esModule) __mf_src__ = __mf_src__.default;\n` +
  `    if (__mf_src__) {\n` +
  `      Object.keys(__mf_src__).forEach(function(k) { if (k !== "__esModule") __mf_flat_ns__[k] = __mf_src__[k]; });\n` +
  `      __mf_flat_ns__.default = "default" in __mf_src__ ? __mf_src__.default : __mf_src__;\n` +
  `    }\n` +
  `    return __mf_flat_ns__;\n` +
  `  }\n` +
  `  var __mf_ns__ = Object.create(null);\n` +
  `  Object.defineProperty(__mf_ns__, Symbol.toStringTag, { value: "Module" });\n` +
  `  var __mf_e__ = __mf_m__.__moduleExports;\n` +
  `  if (__mf_e__ && __mf_e__.default && typeof __mf_e__.default === "object" && __mf_e__.default.__esModule) __mf_e__ = __mf_e__.default;\n` +
  `  Object.keys(__mf_e__).forEach(function(k) { if (k !== "__esModule") __mf_ns__[k] = __mf_e__[k] });\n` +
  `  if ("default" in __mf_e__) __mf_ns__.default = __mf_e__.default;\n` +
  `  else if ("default" in __mf_m__) __mf_ns__.default = __mf_m__.default;\n` +
  `  return __mf_ns__;\n`;
