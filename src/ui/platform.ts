import { listAnalyses, listPostmortems, type Postmortem, type RcaReport } from "../aiops.ts";
import { listArtifacts, type BuildArtifact } from "../artifacts.ts";
import { listTraces, publicLlmConfig, type LlmPublic, type LlmTrace } from "../llm/provider.ts";
import { observeView, type ObserveView } from "../observe.ts";
import { releaseView, type ReleaseView } from "../release.ts";

export interface PlatformView {
  llm: LlmPublic;
  traces: LlmTrace[];
  artifacts: BuildArtifact[];
  releases: ReleaseView;
  observe: ObserveView;
  analyses: RcaReport[];
  postmortems: Postmortem[];
  error: string | null;
}

function emptyRelease(): ReleaseView {
  const blank = {
    name: "staging" as const,
    activeReleaseId: null,
    deployedStack: [],
    port: null,
    sha: null,
    ticketId: null,
    healthy: false,
    updatedAt: "",
    rollbackReleaseId: null,
    url: null,
  };
  return {
    environments: [blank, { ...blank, name: "production" }],
    releases: [],
    audit: [],
  };
}

export function buildPlatform(repo: string): PlatformView {
  try {
    return {
      llm: publicLlmConfig(repo),
      traces: listTraces(repo, 20),
      artifacts: listArtifacts(repo),
      releases: releaseView(repo),
      observe: observeView(repo),
      analyses: listAnalyses(repo).slice(0, 20),
      postmortems: listPostmortems(repo).slice(0, 20),
      error: null,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      llm: {
        enabled: false,
        baseUrl: "",
        model: "",
        temperature: 0.2,
        hasApiKey: false,
        keyHint: "未配置",
        mode: "offline",
        modeLabel: "离线演示模式",
        configuredBy: "default",
      },
      traces: [],
      artifacts: [],
      releases: emptyRelease(),
      observe: { metrics: [], logs: [], alerts: [] },
      analyses: [],
      postmortems: [],
      error: message,
    };
  }
}
