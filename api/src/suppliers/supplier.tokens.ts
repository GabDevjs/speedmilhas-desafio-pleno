/**
 * Token de injeção para o array de clientes de fornecedor.
 *
 * O SearchService depende deste token, não das três classes concretas. É o que
 * torna trivial adicionar um quarto fornecedor: um arquivo novo, duas linhas no
 * suppliers.module.ts e um valor no enum SupplierCode — a orquestração não muda.
 */
export const SUPPLIER_CLIENTS = Symbol('SUPPLIER_CLIENTS');
