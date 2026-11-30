export interface ExecTarget {
  mode: 'local' | 'ssh' | 'agent';
  hostId?: string;
  agentUrl?: string;
  label: string;
}

export interface ExecOutput {
  exitCode: number;
  stdout: string;
  stderr: string;
  error?: string;
}

export interface DockerAvailability {
  available: boolean;
  composeAvailable: boolean;
  versionText: string;
  error?: string;
}

export interface ComposeWarning {
  line: number;
  column: number;
  message: string;
}

export interface MinimalServiceInput {
  name: string;
  image: string;
  network?: string;
  volume?: string;
}

export interface ContainerInfo {
  id: string;
  name: string;
  image: string;
  state: string;
  status: string;
  ports: string;
}
