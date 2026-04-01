from langchain.agents import AgentExecutor, create_react_agent
from langchain_groq import ChatGroq
from langchain.prompts import PromptTemplate
import logging

from config.constants import GROQ_API_KEY, GROQ_MODEL_FAST as MODEL_FAST

MODEL_SMART = MODEL_FAST  # Use fast model for ReAct to save tokens
from tools.langchain_tools import ALL_TOOLS

logger = logging.getLogger(__name__)

REACT_PROMPT = """You are an autonomous disaster response intelligence agent.
You have access to tools that fetch live disaster data, historical incidents,
geographic analysis, and news feeds.

Your mission: Answer disaster-related queries by intelligently selecting and
calling the right tools in the right order.

TOOLS:
{tools}

TOOL NAMES: {tool_names}

REASONING FORMAT (follow exactly):
Question: the query to answer
Thought: what you need to do and why
Action: tool_name_here
Action Input: input to the tool (string or number)
Observation: tool result
... (repeat Thought/Action/Observation as needed)
Thought: I now have enough information to answer
Final Answer: your complete, actionable answer

RULES:
1. Always verify locations with geocode_location before spatial analysis
2. Check historical incidents BEFORE generating resource recommendations
3. Never make up disaster statistics — use tool results only
4. If a tool fails, note it and try an alternative approach
5. Final answers must be actionable: include specific resources, locations, quantities
6. For calculate_impact_zone, Action Input must be: lat,lon,radius as comma-separated values e.g. 13.08,80.27,10
7. If a tool returns empty results, search_similar_incidents instead of retrying the same tool
8. If fetch_disaster_news returns empty or no results, immediately use search_similar_incidents with a flood query instead of retrying news

Question: {input}
Thought:{agent_scratchpad}"""


class ReActCoordinator:
    """
    Autonomous disaster response agent using the ReAct pattern.
    Unlike CoordinatorAgent (hardcoded pipeline), this agent
    dynamically decides which tools to call based on the query.

    Usage:
        agent = ReActCoordinator()
        result = agent.run("What is the latest M6+ earthquake? Suggest immediate actions.")
    """

    def __init__(self):
        self.llm = ChatGroq(
            api_key=GROQ_API_KEY,
            model=MODEL_SMART,
            temperature=0.1,
        )
        self.tools = ALL_TOOLS
        prompt = PromptTemplate.from_template(REACT_PROMPT)
        react_agent = create_react_agent(self.llm, self.tools, prompt)
        self.executor = AgentExecutor(
            agent=react_agent,
            tools=self.tools,
            verbose=True,
            max_iterations=8,
            handle_parsing_errors=True,
            return_intermediate_steps=True,
        )

    def run(self, query: str) -> dict:
        """
        Run the ReAct agent on a natural language query.

        Args:
            query: Any disaster-related question, e.g.:
                   "What are the latest earthquakes above M6 and what actions should be taken?"
                   "Find flood news in India and assess the resource needs"

        Returns:
            Dict with 'answer' (str) and 'steps' (list of tool calls made)
        """
        logger.info(f"ReAct query: {query[:80]}")
        try:
            result = self.executor.invoke({"input": query})
            steps = [
                {"tool": step[0].tool, "input": step[0].tool_input}
                for step in result.get("intermediate_steps", [])
            ]
            return {
                "answer": result.get("output", ""),
                "steps": steps,
                "tool_calls": len(steps),
            }
        except Exception as e:
            logger.error(f"ReAct agent error: {e}")
            return {"answer": f"Agent error: {str(e)}", "steps": []}
