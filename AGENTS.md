# Instruções para agentes

Vale para qualquer agente de código (Claude Code, Codex e outros). O `CLAUDE.md` só importa este arquivo.

Visão geral do projeto no [`README.md`](README.md); decisões em [`docs/adr/`](docs/adr/). Docs em português, código, commits e PRs em inglês ([ADR 0001](docs/adr/0001-idioma-do-projeto.md)).

## Bloco em andamento

Nenhum: o desenvolvimento da versão 1.0.0 está concluído. Falta a [entrada em uso](docs/v1.0.md), na primeira compra da obra (por volta de 31/01/2027). Daqui em diante, só correções e atualizações de segurança. Nada é apagado na produção sem a autorização do desenvolvedor na hora.

## Fechamento de bloco

Quando o último item do bloco entrar no `main`, o bloco ainda não acabou. Comece o fechamento sem esperar pedido, nesta ordem, e diga o que ficou pendente:

1. **Deploy:** o desenvolvedor roda; confira o resultado de fora.
2. **Teste no navegador** das telas novas, depois do deploy (use o roteiro de teste manual do bloco, se houver).
3. **Hotspots:** rode `pnpm hotspots`, leia por que os 5 primeiros mudaram e só divida um arquivo se os motivos forem de assuntos diferentes.
4. **Resumo de estudo** do bloco, com rótulos: tese, argumentos, exemplos, causa → consequência e um resumo em 3 frases.
5. **Quiz** de 5 perguntas, de preferência de múltipla escolha ([ADR 0003](docs/adr/0003-uso-de-ia-no-desenvolvimento.md)). Faça as perguntas e espere as respostas; com menos de 3 acertos, o bloco seguinte é em modo Learning.
6. **Registro:** um PR com as horas e o resultado do quiz em [`docs/horas.md`](docs/horas.md) e, se o próximo bloco já estiver desenhado, a seção "Bloco em andamento" acima.
7. **Status no ai-memory:** reescreva a página `notes/partneroj-status.md` e deixe um handoff.

## Ambiente

Abra o agente na raiz do repositório, dentro do ambiente do devbox (`devbox shell`). As versões de Node, pnpm e das ferramentas abaixo vêm fixas no [`devbox.json`](devbox.json); fora dele elas não estão no PATH.

### Testes de banco (Kiri)

Os testes de `packages/db` e boa parte dos de `apps/api` e `apps/worker` sobem um Postgres pelo Testcontainers. O motor de containers é o Kiri, no lugar do Docker Desktop. Para rodá-los:

- O socket do Kiri muda conforme a instalação: `/run/kiri.sock` ou `/run/kiri/docker.sock`. A conta do WSL precisa estar no grupo dono dele (`ls -l` no socket mostra qual é).
- O Testcontainers não acha o socket sozinho. Ele precisa destas variáveis no `~/.bashrc`:

  ```sh
  for socket in /run/kiri.sock /run/kiri/docker.sock; do
    if [ -S "$socket" ]; then
      export DOCKER_HOST="unix://$socket"
      # O socket dentro da VM do Kiri, onde o Ryuk do Testcontainers roda.
      export TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE=/var/run/docker.sock
      break
    fi
  done
  ```

- Para conferir, `curl -s --unix-socket "${DOCKER_HOST#unix://}" http://localhost/info` deve trazer `"OperatingSystem":"Kiri"`. Não depende do comando `docker`.

Sem isso, esses testes falham com `Could not find a working container runtime strategy`.

## Inteligência de código (LSP)

O projeto usa o `typescript-language-server` (fixo no `devbox.json`) para ir à definição, achar referências e ver erros de tipo. Prefira isso a buscar texto quando a pergunta for sobre um símbolo.

| Agente       | Como ele chega ao LSP                                                                                                        | O que fazer                                                                |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Claude Code  | Plugin oficial `typescript-lsp`, ativado em [`.claude/settings.json`](.claude/settings.json)                                 | Nada: abrir dentro do devbox basta.                                        |
| Codex        | Ponte `mcp-language-server` (fixa no `devbox.json`), servidor MCP `typescript` em [`.codex/config.toml`](.codex/config.toml) | Marcar o projeto como confiável no Codex; sem isso ele ignora o `.codex/`. |
| Outro agente | Servidor MCP por stdio: `mcp-language-server --workspace . --lsp typescript-language-server -- --stdio`                      | Configurar esse comando no agente, rodando da raiz.                        |

No Codex só as ferramentas de leitura estão ligadas (`definition`, `references`, `hover`, `diagnostics`); as edições passam pelo fluxo normal do agente.

Não adicione outro indexador de código (Serena, GitNexus, CodeGraphContext e afins) sem combinar antes: o repositório é pequeno, e cada um traz dependências de terceiros.

## Estilo de resposta, quiz e modo Learning

As regras de aprendizado estão no [ADR 0003](docs/adr/0003-uso-de-ia-no-desenvolvimento.md): explicar o código e as decisões, quiz de 5 perguntas no fim de cada bloco e modo Learning no bloco seguinte quando o resultado for menor que 3/5. Leia o ADR antes de começar ou fechar um bloco.

| Agente       | Modo normal                                                                            | Modo Learning                                                                                              |
| ------------ | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Claude Code  | Output style `Explanatory`, fixado em [`.claude/settings.json`](.claude/settings.json) | `/config` → Output style → `Learning` (vale a partir da sessão seguinte)                                   |
| Outro agente | Seguir o "Modo normal" abaixo                                                          | Seguir o "Modo Learning" abaixo quando o desenvolvedor disser "modo Learning", até ele dizer "modo normal" |

**Modo normal:** antes e depois de escrever código, inclua blocos curtos como este, com 2 ou 3 pontos sobre este código e as decisões dele, e não sobre programação em geral:

```
★ Insight ─────────────────────────────────────
- ...
─────────────────────────────────────────────────
```

**Modo Learning:** além dos blocos de Insight, deixe para o desenvolvedor escrever os trechos de 2 a 10 linhas em que há uma decisão de verdade (uma regra de negócio, uma restrição, um tratamento de erro). Monte o resto, marque o lugar com `TODO(human)`, peça a contribuição neste formato e pare até ele responder:

```
● Learn by Doing
Contexto: o que já está pronto e por que esta decisão importa.
Sua tarefa: o que escrever, em qual arquivo, no TODO(human).
Orientação: o que considerar e quais são as opções.
```

Depois que ele escrever, comente o que ficou bom e o que poderia mudar, e siga. Registre em [`docs/horas.md`](docs/horas.md) o que o desenvolvedor escreveu, como nos blocos anteriores.

## Commits

O e-mail do autor tem que ser o `noreply` do GitHub, `63001165+solracjunio@users.noreply.github.com`; com outro, o GitHub recusa o push. Se o git local estiver com outro e-mail, use `git -c user.email=… commit`.
