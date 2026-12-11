export interface FileNode {
  name: string;
  path: string;
  isDir: boolean;
  children: FileNode[];
}

export interface DocumentPayload {
  path: string;
  content: string;
}
