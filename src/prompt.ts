import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { HttpError } from "./errors.js";

export async function promptForModel(models: string[]): Promise<string> {
  if (models.length === 0) {
    throw new HttpError(
      400,
      "model_not_found",
      "No Ollama models were found. Try \"ollama list\" after pulling a model."
    );
  }

  const prompt = createInterface({ input, output });

  try {
    console.log("Choose an Ollama model:");
    for (const [index, model] of models.entries()) {
      console.log(`${index + 1}. ${model}`);
    }

    while (true) {
      const answer = (await prompt.question("Enter the model number: ")).trim();
      const selectedIndex = Number.parseInt(answer, 10);

      if (
        Number.isInteger(selectedIndex) &&
        selectedIndex >= 1 &&
        selectedIndex <= models.length
      ) {
        return models[selectedIndex - 1]!;
      }

      console.log(`Please enter a number between 1 and ${models.length}.`);
    }
  } finally {
    prompt.close();
  }
}
