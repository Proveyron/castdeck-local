// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Miguel Kallemback / flue.live — CastDeck
// Registro central de processos filhos (FFmpeg/conversões/remux) para garantir
// encerramento síncrono no shutdown/exit e evitar processos órfãos.

const activeChildren = new Set();

export function trackChild(proc) {
  if (!proc) return proc;
  activeChildren.add(proc);
  const drop = () => activeChildren.delete(proc);
  proc.once?.('exit', drop);
  proc.once?.('close', drop);
  proc.once?.('error', drop);
  return proc;
}

export function killAllChildrenSync() {
  for (const proc of [...activeChildren]) {
    try {
      if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL');
    } catch {}
    activeChildren.delete(proc);
  }
}

export function activeChildCount() {
  return activeChildren.size;
}
