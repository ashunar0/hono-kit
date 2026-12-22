// expect: domains(imports) | the component imports only its types
import { searchBooks } from "#/queries/searchBooks";

export const Fetching = (props) => <p>{searchBooks(props.db)}</p>;
