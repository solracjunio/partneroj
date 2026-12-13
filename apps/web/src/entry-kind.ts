/** Display name and articles for an entry and for the reversal that names it. */
export function entryKind(type: string): {
  label: string;
  definite: string;
  indefinite: string;
} {
  switch (type) {
    case "expense":
      return { label: "Gasto", definite: "o gasto", indefinite: "um gasto" };
    case "contribution":
      return {
        label: "Aporte em dinheiro",
        definite: "o aporte em dinheiro",
        indefinite: "um aporte em dinheiro",
      };
    case "in-kind":
      return {
        label: "Aporte em bens",
        definite: "o aporte em bens",
        indefinite: "um aporte em bens",
      };
    case "withdrawal":
      return {
        label: "Retirada",
        definite: "a retirada",
        indefinite: "uma retirada",
      };
    case "income":
      return {
        label: "Receita",
        definite: "a receita",
        indefinite: "uma receita",
      };
    case "transfer":
      return {
        label: "Transferência",
        definite: "a transferência",
        indefinite: "uma transferência",
      };
    case "reimbursement":
      return {
        label: "Reembolso",
        definite: "o reembolso",
        indefinite: "um reembolso",
      };
    default:
      return {
        label: "Lançamento",
        definite: "o lançamento",
        indefinite: "um lançamento",
      };
  }
}
