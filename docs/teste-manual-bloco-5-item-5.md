# Teste manual — comparar a correção antes do voto

Use uma sociedade fictícia e dois sócios votantes. Deixe a API local no ar e prepare um gasto do bolso com descrição e categoria ativa. Crie outro projeto na mesma sociedade **depois** de anotar o link do gasto; o projeto atual deve ser diferente do projeto do gasto.

## Preparar

Na raiz do repositório, dentro de `devbox shell`, execute na ordem:

```sh
pnpm --filter './packages/*' build
pnpm --filter @partneroj/web test --reporter=dot src/BallotPage.test.tsx src/ContestEntry.test.tsx
pnpm --filter @partneroj/web dev
```

O build e os testes devem passar. O Vite usa a API local na porta 3000. Se houver um ambiente descartável publicado, use o endereço dele para testar no celular.

## Conferir

1. Abra o gasto pelo link anotado. Em **Discordo deste lançamento → Corrigir os dados do gasto**, confira o nome do projeto original e a categoria já selecionada. Mude valor, dia e descrição; confira que a competência informada continua a original. Escreva o motivo e abra a votação.
2. Com o outro sócio, abra a votação. Antes dos botões, confira **Original** e **Proposta**: valores, datas, competência, origem, categoria e descrições. O dia proposto mudou, mas a competência é igual nas duas colunas. A leitura continua disponível durante a votação.
3. No navegador, bloqueie temporariamente só a requisição `GET /api/entries/{id}` e recarregue a votação. A proposta continua visível; o original aparece indisponível e não há botões de voto. Libere a requisição e clique em **Tentar de novo**. A comparação e os botões devem voltar se a votação ainda estiver aberta.
4. Em outro gasto do bolso, arquive a categoria original e crie outra com o mesmo nome. Ao corrigir, confira o aviso sobre a categoria original e o seletor sem escolha automática.
5. Em uma sessão de outra sociedade, abra o link do gasto. O lançamento não deve ser exibido.
