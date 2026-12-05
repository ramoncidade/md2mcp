export {
  InMemoryArtifactReader,
  isValidDocumentId,
  isValidDocumentUri,
  type ArtifactReader,
  type SpikeDocumentMetadata,
  type SpikeDocumentRecord,
  type SpikeManifestSummary,
} from "./ports/artifact-reader.js";
export {
  createSpikeArtifactReader,
  SPIKE_BUILD_VERSION,
  SPIKE_DOCUMENTS,
} from "./fixtures/spike-artifacts.js";
export {
  createSpikeMcpServer,
  type SpikeMcpServerOptions,
} from "./mcp/server.js";
export {
  createPortableMcpHttpHandler,
  type PortableMcpHttpHandlerOptions,
} from "./mcp/http-handler.js";
