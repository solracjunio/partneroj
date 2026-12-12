# Teste manual — votação sobre membro

Use um ambiente de teste com a migração `0022_open_member_ballot` aplicada. Não faça o teste na sociedade real. Prepare uma sociedade descartável com exatamente dois administradores, um sócio e um leitor. Use um perfil separado de navegador para cada membro, para manter as sessões distintas.

Na raiz do repositório, os testes automatizados deste fluxo podem ser rodados nesta ordem (o segundo comando usa o Kiri):

```sh
devbox run -- pnpm --filter './packages/*' build
devbox run -- pnpm --filter @partneroj/api exec vitest run src/ballots/ballots.controller.test.ts --maxWorkers=1 --reporter=dot -t 'member ballots API'
devbox run -- pnpm --filter @partneroj/web exec vitest run src/BallotsPage.test.tsx src/BallotPage.test.tsx --reporter=dot
```

Os três comandos devem terminar sem falhas. No ambiente de teste:

1. Como leitor, abra `/votacoes`. O botão **Votar sobre membro** não aparece.
2. Como sócio, vá a **Votações → Votar sobre membro**, escolha o leitor, preencha o motivo e abra. A tela deve mostrar **Tornar [nome] sócio** e o eleitorado deve ter três pessoas. Antes de votar, tente abrir outra votação sobre a mesma pessoa em outro perfil: a tela deve informar que já existe uma votação em andamento.
3. Registre **Concordo** com dois dos três eleitores. Um voto não basta; o segundo aprova a proposta. No perfil do ex-leitor, abra `/votacoes` de novo: agora ele pode iniciar uma votação. A proposta original continua registrada como **Tornar [nome] sócio**.
4. Abra uma nova votação sobre a mesma pessoa. Agora a proposta é **Tornar [nome] leitor**, com quatro eleitores. Três votos favoráveis aprovam. Depois de recarregar a página, a pessoa voltou a ser leitora e não pode abrir outra votação.
5. Abra uma votação sobre um dos dois administradores e registre dois votos favoráveis. A votação deve encerrar **Sem efeito**, com a explicação de que a sociedade precisa manter dois administradores. O papel do alvo não deve mudar.
