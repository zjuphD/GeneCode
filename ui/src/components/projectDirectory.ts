/** Use the server's path convention, even if the browser runs on a different OS. */
function directoryPath(path: string): string {
  const windows = /^(?:[a-z]:[\\/]|\\\\)/i.test(path);
  return (windows ? path.replace(/\\/g, "/") : path).replace(/\/+$/, "");
}

export function rootLabel(root: string): string {
  return directoryPath(root).split("/").pop() || root;
}

export function isInsideRoot(path: string, root: string): boolean {
  const current = directoryPath(path);
  const base = directoryPath(root);
  return current === base || current.startsWith(base + "/");
}

export function parentDirectory(directory: string, roots: string[]): string | null {
  const path = directoryPath(directory);
  const index = path.lastIndexOf("/");
  if (index < 0) return null;
  const parent = path.slice(0, index) || "/";
  const target = /^[a-z]:$/i.test(parent) ? parent + "/" : parent;
  if (!roots.some((root) => isInsideRoot(target, root))) return null;
  return directory.includes("\\") && !directory.startsWith("/") ? target.replace(/\//g, "\\") : target;
}
