/**
 * Запрос на создание персонажа извне библиотеки (главная, верхняя панель):
 * `menu` — лист всех способов создания, `group` — сбор групповой сцены,
 * `import` — импорт карточки.
 */
export type CreateKind = "menu" | "group" | "import";

export interface CreateIntent {
  kind: CreateKind;
}
