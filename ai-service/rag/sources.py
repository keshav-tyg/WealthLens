from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Source:
    url: str
    title: str
    publisher: str
    kind: str  # "GOV" | "COMMERCIAL"


SEED_SOURCES: list[Source] = [
    # =========== CFPB (Consumer Financial Protection Bureau) ===========
    Source(
        url="https://files.consumerfinance.gov/f/documents/cfpb_ymyg-savings-booklet.pdf",
        title="Building your savings? Start with small goals",
        publisher="CFPB",
        kind="GOV",
    ),
    Source(
        url="https://files.consumerfinance.gov/f/documents/cfpb_your-money-your-goals_financial-empowerment_toolkit.pdf",
        title="Your Money Your Goals — Financial empowerment toolkit",
        publisher="CFPB",
        kind="GOV",
    ),
    Source(
        url="https://files.consumerfinance.gov/f/documents/cfpb_ymyg_focus-on-people-with-disabilities.pdf",
        title="Your Money Your Goals — Focus on people with disabilities",
        publisher="CFPB",
        kind="GOV",
    ),
    Source(
        url="https://www.consumerfinance.gov/an-essential-guide-to-building-an-emergency-fund/",
        title="An essential guide to building an emergency fund",
        publisher="CFPB",
        kind="GOV",
    ),
    Source(
        url="https://files.consumerfinance.gov/f/documents/cfpb_your-home-loan-toolkit.pdf",
        title="Your home loan toolkit",
        publisher="CFPB",
        kind="GOV",
    ),
    Source(
        url="https://www.consumerfinance.gov/ask-cfpb/what-is-the-difference-between-a-fixed-rate-and-adjustable-rate-mortgage-arm-loan-en-100/",
        title="Fixed-rate and adjustable-rate mortgages",
        publisher="CFPB",
        kind="GOV",
    ),
    Source(
        url="https://www.consumerfinance.gov/ask-cfpb/what-is-the-difference-between-a-loan-interest-rate-and-the-apr-en-733/",
        title="Loan interest rate and APR",
        publisher="CFPB",
        kind="GOV",
    ),
    Source(
        url="https://www.consumerfinance.gov/ask-cfpb/what-is-a-credit-card-interest-rate-what-does-apr-mean-en-44/",
        title="Credit card interest rates and APR",
        publisher="CFPB",
        kind="GOV",
    ),
    Source(
        url="https://www.consumerfinance.gov/ask-cfpb/how-does-compound-interest-work-en-1683/",
        title="How compound interest works",
        publisher="CFPB",
        kind="GOV",
    ),
    # =========== IRS (Internal Revenue Service) ===========
    Source(
        url="https://www.irs.gov/pub/irs-pdf/p17.pdf",
        title="Publication 17: Your Federal Income Tax",
        publisher="IRS",
        kind="GOV",
    ),
    Source(
        url="https://www.irs.gov/pub/irs-pdf/p590a.pdf",
        title="Publication 590-A: Contributions to Individual Retirement Arrangements",
        publisher="IRS",
        kind="GOV",
    ),
    Source(
        url="https://www.irs.gov/pub/irs-pdf/p590b.pdf",
        title="Publication 590-B: Distributions from Individual Retirement Arrangements",
        publisher="IRS",
        kind="GOV",
    ),
    # =========== SEC (Securities and Exchange Commission) ===========
    Source(
        url="https://www.sec.gov/investor/pubs/sec-guide-to-savings-and-investing.pdf",
        title="Saving and Investing: A Roadmap to Your Financial Security",
        publisher="SEC",
        kind="GOV",
    ),
    Source(
        url="https://www.sec.gov/investor/pubs/sec-guide-to-mutual-funds.pdf",
        title="Mutual Funds and ETFs: A Guide for Investors",
        publisher="SEC",
        kind="GOV",
    ),
    Source(
        url="https://www.sec.gov/investor/alerts/ib_fees_expenses.pdf",
        title="How Fees and Expenses Affect Your Investment Portfolio",
        publisher="SEC",
        kind="GOV",
    ),
    Source(
        url="https://www.sec.gov/about/reports-publications/investorpubsassetallocationhtm",
        title="Beginners' Guide to Asset Allocation, Diversification, and Rebalancing",
        publisher="SEC",
        kind="GOV",
    ),
    # =========== DOL (Department of Labor) ===========
    Source(
        url="https://www.dol.gov/agencies/ebsa/about-ebsa/our-activities/resource-center/publications/savings-fitness",
        title="Savings Fitness: A Guide to Your Money and Your Financial Future",
        publisher="DOL",
        kind="GOV",
    ),
    # =========== FDIC (Federal Deposit Insurance Corporation) ===========
    Source(
        url="https://www.fdic.gov/resources/deposit-insurance/brochures/deposits-at-a-glance",
        title="Deposit Insurance at a Glance",
        publisher="FDIC",
        kind="GOV",
    ),
]
