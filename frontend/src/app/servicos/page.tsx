import ResourceList from "@/components/resource-list";

export default function ServicosPage() {
  return (
    <ResourceList
      title="Serviços"
      endpoint="servicos"
      fields={[
        { label: "Nome", key: "nome" },
        { label: "Duração (min)", key: "duracao_minutos" },
        { label: "Preço", key: "preco" },
      ]}
    />
  );
}
