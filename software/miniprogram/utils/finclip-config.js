module.exports = {
  // Shared ECS service used by FinClip Studio and published builds.
  localServiceOrigin: 'https://47.95.255.102/finclip-api',
  // The current FinClip mobile runtime does not reliably render native map
  // tiles. Use the bundled scenic map until a provider-backed native map is configured.
  nativeMap: false,
  // Optional HTTPS origin of an authorized Jingyu Express question-answering service.
  gatewayOrigin: ''
}
