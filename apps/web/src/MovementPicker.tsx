import { movementChoices, navigate } from "./routes";

export function MovementPicker() {
  return (
    <section>
      <h1>Outros lançamentos</h1>
      <div className="actions">
        {Object.values(movementChoices).map(({ title, path }) => (
          <button
            key={path}
            type="button"
            className="secondary"
            onClick={() => navigate(path)}
          >
            {title}
          </button>
        ))}
        <button
          type="button"
          className="secondary"
          onClick={() => navigate("/")}
        >
          Voltar
        </button>
      </div>
    </section>
  );
}
