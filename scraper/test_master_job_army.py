import unittest

from master_job_army import (
    TARGET_PLATFORMS,
    extract_page_contacts,
    is_individual_job_url,
    is_job_url_for_platform,
    is_valid_lead,
)


class LinkedInDiscoveryTests(unittest.TestCase):
    def setUp(self):
        self.linkedin = next(platform for platform in TARGET_PLATFORMS if platform["name"] == "LinkedIn")

    def test_accepts_public_linkedin_job_pages(self):
        self.assertTrue(
            is_job_url_for_platform(
                "https://www.linkedin.com/jobs/view/1234567890/",
                self.linkedin,
            )
        )

    def test_rejects_non_job_and_lookalike_urls(self):
        self.assertFalse(
            is_job_url_for_platform(
                "https://www.linkedin.com/company/example/jobs/",
                self.linkedin,
            )
        )
        self.assertFalse(
            is_job_url_for_platform(
                "https://linkedin.com.example.org/jobs/view/1234567890/",
                self.linkedin,
            )
        )

    def test_does_not_invent_contact_details(self):
        self.assertEqual(extract_page_contacts(object(), "No contact details published.", "Example Co"), "Not Disclosed")

    def test_strict_listing_filter_accepts_individual_job_pages_only(self):
        linkedin = next(platform for platform in TARGET_PLATFORMS if platform["name"] == "LinkedIn")
        indeed = next(platform for platform in TARGET_PLATFORMS if platform["name"] == "Indeed")
        internshala = next(platform for platform in TARGET_PLATFORMS if platform["name"] == "Internshala")

        self.assertTrue(is_individual_job_url("https://www.linkedin.com/jobs/view/1234567890/", linkedin))
        self.assertTrue(is_individual_job_url("https://in.indeed.com/viewjob?jk=abc123", indeed))
        self.assertTrue(is_individual_job_url("https://internshala.com/internship/detail/software-internship-123", internshala))
        self.assertFalse(is_individual_job_url("https://wellfound.com/role/l/product-analyst/india", next(
            platform for platform in TARGET_PLATFORMS if platform["name"] == "Wellfound"
        )))
        self.assertFalse(is_individual_job_url("https://in.indeed.com/jobs?q=developer", indeed))
        self.assertFalse(is_individual_job_url("https://in.indeed.com/viewjob?from=search", indeed))

    def test_rejects_job_pages_that_only_show_access_or_search_errors(self):
        lead = {
            "JOB TITLE": "Software Development Internship",
            "COMPANY": "Example Company",
            "FULL DESCRIPTION": "Your account is put on hold. Login with Google to continue.",
            "VERIFICATION": "Verified",
        }
        self.assertFalse(is_valid_lead(lead))

        lead["FULL DESCRIPTION"] = (
            "This button displays the currently selected search type. "
            "Expand search to find jobs."
        )
        self.assertFalse(is_valid_lead(lead))


if __name__ == "__main__":
    unittest.main()
